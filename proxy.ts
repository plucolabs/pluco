import { NextResponse, type NextRequest } from "next/server";
import { buildCspPolicy, CSP_REPORT_PATH, cspHeaderName, generateNonce } from "./lib/csp";

/**
 * Per-request CSP nonce (Next 16 renamed middleware to proxy; this is
 * that file). For every document request:
 * - generate a fresh nonce and build the policy (lib/csp.ts),
 * - set x-nonce + Content-Security-Policy on the *request* headers so
 *   Next extracts the nonce and stamps it on its framework/inline
 *   scripts during SSR (this must be the enforcing header name on the
 *   request even in Report-Only mode, or Next never applies the nonce),
 * - set the policy on the *response* under the mode's header name
 *   (Report-Only until the blocker in lib/csp.ts is resolved), plus
 *   Reporting-Endpoints for the report-to directive.
 * Incoming x-nonce/CSP request headers are always overwritten, so a
 * client cannot pin a known nonce.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = generateNonce();
  const policy = buildCspPolicy({
    nonce,
    dev: process.env.NODE_ENV === "development",
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(cspHeaderName(), policy);
  response.headers.set("Reporting-Endpoints", `csp="${CSP_REPORT_PATH}"`);
  return response;
}

export const config = {
  matcher: [
    {
      // Documents only: API routes, Next static/image assets, the
      // favicon and public files with an extension do not need a
      // nonce (public/_headers and next.config.ts cover their other
      // security headers). Prefetches are skipped per Next's CSP
      // guide — the real navigation gets its own nonce.
      source: "/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
