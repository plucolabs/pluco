/**
 * CSP violation report sink (Reporting API + legacy report-uri).
 *
 * The policy in next.config.ts is Report-Only while wallet sign-in flows
 * are checked against it; reports land here so violations are visible in
 * Worker logs before any enforcement. Only the violated directive and
 * disposition are logged (sampled, so a report flood cannot flood the
 * logs) — never the document/blocked URIs, which can carry paths and
 * query strings. Bodies are capped by declared length and while
 * streaming. Always 204: a report endpoint must not become an oracle
 * or an error surface, whatever it is sent.
 */

const MAX_BODY_BYTES = 16_384;
const SAFE_TOKEN = /^[a-z][a-z0-9-]{0,63}$/;

function safeToken(value: unknown): string | null {
  return typeof value === "string" && SAFE_TOKEN.test(value) ? value : null;
}

/** Directive + disposition from either report format, nothing else. */
function summarize(payload: unknown): { directive: string; disposition: string } | null {
  // Reporting API: [{ type: "csp-violation", body: { effectiveDirective, disposition } }]
  if (Array.isArray(payload)) {
    for (const entry of payload.slice(0, 10)) {
      if (!entry || typeof entry !== "object") continue;
      const body = (entry as Record<string, unknown>).body;
      if (!body || typeof body !== "object") continue;
      const row = body as Record<string, unknown>;
      const directive = safeToken(row.effectiveDirective) ?? safeToken(row.violatedDirective);
      if (directive) return { directive, disposition: safeToken(row.disposition) ?? "unknown" };
    }
    return null;
  }
  // Legacy report-uri: { "csp-report": { "violated-directive", disposition } }
  if (payload && typeof payload === "object") {
    const report = (payload as Record<string, unknown>)["csp-report"];
    if (report && typeof report === "object") {
      const row = report as Record<string, unknown>;
      const raw = row["effective-directive"] ?? row["violated-directive"];
      const directive = safeToken(typeof raw === "string" ? raw.split(/\s+/)[0] : raw);
      if (directive) return { directive, disposition: safeToken(row.disposition) ?? "unknown" };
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
  try {
    const text = await readBodyCapped(request);
    if (text !== null) {
      const summary = summarize(JSON.parse(text) as unknown);
      if (summary) {
        const { log, suppressed } = shouldLog(summary.directive + " " + summary.disposition, Date.now());
        if (log) {
          console.warn(
            "[csp-report]",
            summary.directive,
            summary.disposition,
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
