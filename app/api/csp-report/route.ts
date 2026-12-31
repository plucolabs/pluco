/**
 * CSP violation report sink (Reporting API + legacy report-uri).
 *
 * The full policy is enforced by worker.ts (lib/csp.ts); reports land
 * here so a wallet/auth host the enumeration missed is visible in
 * Worker logs instead of failing silently. Only the violated
 * directive, disposition and blocked ORIGIN (scheme + host, never
 * path or query) are logged, sampled so a report flood cannot flood
 * the logs. Bodies are capped by declared length and while
 * streaming. Always 204: a report endpoint must not become an oracle
 * or an error surface, whatever it is sent.
 *
 * Rate limited per client (lib/server-guard token bucket): over-limit
 * reports are dropped before the body is even read, still with a 204,
 * so a report flood costs no body parsing, JSON work or log volume.
 * The bucket is per Worker isolate, not a distributed quota.
 */

import { clientKey, createRateLimiter } from "../../../lib/server-guard.ts";

/** Burst 30, then 1 report/second sustained, per client key. */
const reportLimiter = createRateLimiter({
  capacity: 30,
  refillPerSecond: 1,
  maxKeys: 10_000,
});

const MAX_BODY_BYTES = 16_384;
const SAFE_TOKEN = /^[a-z][a-z0-9-]{0,63}$/;

const DIRECTIVES = new Set([
  "default-src","script-src","script-src-elem","script-src-attr","style-src","style-src-elem","style-src-attr",
  "img-src","media-src","font-src","connect-src","frame-src","child-src","worker-src","object-src","base-uri",
  "form-action","frame-ancestors","manifest-src","prefetch-src","navigate-to","report-to","report-uri","sandbox",
  "upgrade-insecure-requests","block-all-mixed-content","require-trusted-types-for","trusted-types",
]);
const DISPOSITIONS = new Set(["enforce", "report"]);

function safeToken(value: unknown): string | null {
  return typeof value === "string" && SAFE_TOKEN.test(value) ? value : null;
}
function safeDirective(value: unknown): string | null {
  const token = safeToken(value);
  return token && DIRECTIVES.has(token) ? token : null;
}
function safeDisposition(value: unknown): string {
  const token = safeToken(value);
  return token && DISPOSITIONS.has(token) ? token : "unknown";
}

/**
 * Blocked origin only (scheme + host): enough to name a wallet/auth
 * host missing from lib/csp.ts, never the path/query, which can
 * carry tokens. CSP keyword values (inline/eval/data/blob) pass
 * through as-is; anything unparseable is "unknown".
 */
function safeBlockedOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 512) return "unknown";
  if (["inline", "eval", "data", "blob", "self"].includes(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "wss:") return "unknown";
    return url.origin;
  } catch {
    return "unknown";
  }
}

/** Directive + disposition from either report format, nothing else. */
function summarize(payload: unknown): { directive: string; disposition: string; blockedOrigin: string } | null {
  // Reporting API: [{ type: "csp-violation", body: { effectiveDirective, disposition } }]
  if (Array.isArray(payload)) {
    for (const entry of payload.slice(0, 10)) {
      if (!entry || typeof entry !== "object") continue;
      const body = (entry as Record<string, unknown>).body;
      if (!body || typeof body !== "object") continue;
      const row = body as Record<string, unknown>;
      const directive = safeDirective(row.effectiveDirective) ?? safeDirective(row.violatedDirective);
      if (directive) return { directive, disposition: safeDisposition(row.disposition), blockedOrigin: safeBlockedOrigin(row.blockedURL ?? row.blockedUri) };
    }
    return null;
  }
  // Legacy report-uri: { "csp-report": { "violated-directive", disposition } }
  if (payload && typeof payload === "object") {
    const report = (payload as Record<string, unknown>)["csp-report"];
    if (report && typeof report === "object") {
      const row = report as Record<string, unknown>;
      const raw = row["effective-directive"] ?? row["violated-directive"];
      const directive = safeDirective(typeof raw === "string" ? raw.split(/\s+/)[0] : raw);
      if (directive) return { directive, disposition: safeDisposition(row.disposition), blockedOrigin: safeBlockedOrigin(row["blocked-uri"]) };
    }
  }
  return null;
}

// Log sampling: a flood of identical reports (or a hostile poster) must
// not flood Worker logs. Per directive+disposition, log the first few
// in each minute, then 1 in 100, noting how many were suppressed.
const LOG_WINDOW_MS = 60_000;
const LOG_FIRST_PER_WINDOW = 5;
const LOG_SAMPLE_EVERY = 100;
const logWindows = new Map<string, { windowStart: number; seen: number; suppressed: number }>();

function shouldLog(key: string, now: number): { log: boolean; suppressed: number } {
  let entry = logWindows.get(key);
  if (!entry || now - entry.windowStart >= LOG_WINDOW_MS) {
    entry = { windowStart: now, seen: 0, suppressed: 0 };
    logWindows.set(key, entry);
    // Bound the map: directives are a small closed set, but a poster
    // cannot grow it without limit either.
    if (logWindows.size > 64) {
      for (const [other, value] of logWindows) {
        if (now - value.windowStart >= LOG_WINDOW_MS) logWindows.delete(other);
      }
      // Hard cap: evict oldest-inserted beyond 64 so rotating keys
      // cannot grow the map (or the log) without bound.
      while (logWindows.size > 64) {
        const oldest = logWindows.keys().next().value;
        if (oldest === undefined) break;
        logWindows.delete(oldest);
      }
    }
  }
  entry.seen += 1;
  if (entry.seen <= LOG_FIRST_PER_WINDOW || entry.seen % LOG_SAMPLE_EVERY === 0) {
    const suppressed = entry.suppressed;
    entry.suppressed = 0;
    return { log: true, suppressed };
  }
  entry.suppressed += 1;
  return { log: false, suppressed: 0 };
}

/**
 * Read the report body with a hard cap: a declared Content-Length over
 * the cap is rejected without reading, and the stream is cancelled as
 * soon as the cap is crossed (declared length is never trusted alone).
 * Returns null for an oversized body.
 */
async function readBodyCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) {
    const text = await request.text();
    return text.length > MAX_BODY_BYTES ? null : text;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function POST(request: Request): Promise<Response> {
  // Drop over-limit reports silently (still 204, see header comment):
  // no body read, no parse, no log.
  if (!reportLimiter.consume(clientKey(request.headers)).allowed) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const text = await readBodyCapped(request);
    if (text !== null) {
      const summary = summarize(JSON.parse(text) as unknown);
      if (summary) {
        const { log, suppressed } = shouldLog(summary.directive + " " + summary.disposition + " " + summary.blockedOrigin, Date.now());
        if (log) {
          console.warn(
            "[csp-report]",
            summary.directive,
            summary.disposition,
            summary.blockedOrigin,
            ...(suppressed > 0 ? ["(+" + suppressed + " similar suppressed)"] : []),
          );
        }
      }
    }
  } catch {
    // Unparseable/oversized report: drop it silently, still 204.
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
