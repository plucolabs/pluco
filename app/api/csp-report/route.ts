/**
 * CSP violation report sink (Reporting API + legacy report-uri).
 *
 * The policy in next.config.ts is Report-Only while wallet sign-in flows
 * are checked against it; reports land here so violations are visible in
 * Worker logs before any enforcement. Only the violated directive and
 * disposition are logged — never the document/blocked URIs, which can
 * carry paths and query strings. Always 204: a report endpoint must not
 * become an oracle or an error surface, whatever it is sent.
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

export async function POST(request: Request): Promise<Response> {
  try {
    const text = await request.text();
    if (text.length <= MAX_BODY_BYTES) {
      const summary = summarize(JSON.parse(text) as unknown);
      if (summary) console.warn("[csp-report]", summary.directive, summary.disposition);
    }
  } catch {
    // Unparseable/oversized report: drop it silently, still 204.
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
