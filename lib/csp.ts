/**
 * Content-Security-Policy, as a pure policy builder (no Next.js imports,
 * so tests/csp.test.mjs can import it directly). proxy.ts — Next 16's
 * renamed middleware — generates a fresh nonce per request, asks this
 * module for the policy, and sets it on the request (so Next stamps the
 * nonce onto its own inline/framework scripts) and on the response.
 *
 * Enforcement decision (2026-12-31, worker flip): the FULL policy is
 * ENFORCED in production by the Cloudflare Worker entry (worker.ts),
 * which wraps the OpenNext worker, stamps a fresh nonce onto every
 * <script> in the HTML it returns (HTMLRewriter) and replaces the
 * headers Next set with the enforcing policy for that same nonce.
 * That removes the old blocker -- statically prerendered / ISR HTML
 * is baked nonce-less, so a nonce minted in proxy.ts never matched
 * the scripts in cached pages -- without forcing every page dynamic
 * and deleting static/ISR caching. The Next layer itself still
 * emits Report-Only + the enforcing subset (CSP_ENFORCE=false):
 * `next start` has no Worker in front of it, and the subset keeps
 * object-src/base-uri/frame-ancestors/script-src-attr/worker-src/
 * manifest-src enforced even there. In production the Worker strips
 * the Report-Only header, so browsers see exactly one policy: the
 * full enforcing one. The policy is nonce + 'strict-dynamic' for
 * scripts, no
 * 'unsafe-eval' and no 'unsafe-inline' in script-src (production),
 * enumerated wallet hosts, and a report sink so violations are visible
 * in Worker logs (app/api/csp-report) before the switch is flipped.
 *
 * Honest limits, unchanged from the previous next.config.ts policy:
 * - connect-src keeps `https:` wholesale: token/collection metadata
 *   JSON is fetched from arbitrary creator hosts, RPC/price/explorer
 *   endpoints span dozens of origins, and NEXT_PUBLIC_BASE_RPC_URL may
 *   point at any custom HTTPS RPC. An enumerated connect list would
 *   break creator metadata and custom RPCs. So this CSP is not an
 *   exfiltration boundary; its value is restricting script, frame,
 *   object, base-uri and form-action origins. Sockets (wss:) ARE
 *   enumerated — a custom wss RPC would need adding explicitly.
 * - img-src/media-src keep `https:`: artwork comes from arbitrary
 *   creator/IPFS-gateway hosts by design.
 * - style-src keeps 'unsafe-inline': the app uses React inline style
 *   attributes throughout and the wallet SDKs inject <style> elements;
 *   a nonce cannot cover style attributes, and putting a nonce in
 *   style-src would make browsers ignore 'unsafe-inline' for style
 *   elements and break SDK-injected styles. Script execution — the
 *   XSS-relevant surface — is nonce/strict-dynamic only.
 */

/** Report sink; trailing slash matches trailingSlash routing. */
export const CSP_REPORT_PATH = "/api/csp-report/";

/**
 * Whether proxy.ts (the Next layer) sends the enforcing header or
 * Report-Only. This stays false: a per-request nonce minted in
 * proxy.ts only matches scripts on dynamically rendered pages.
 * Statically prerendered and ISR-cached pages (the bulk of this
 * app) are baked without any nonce -- measured 2026-12-31: the
 * prerendered home page carried a fresh header nonce while 0 of its
 * 39 <script> tags carried that nonce. Enforcing at the Next layer
 * would block Next's own bootstrap scripts on every cached page.
 *
 * Production enforcement therefore happens one layer out, in
 * worker.ts: it receives the finished HTML (static, ISR or dynamic
 * -- it does not matter), generates the nonce, stamps it onto every
 * script tag with HTMLRewriter, and sets the enforcing policy for
 * that nonce, removing Next's Report-Only header. Static/ISR
 * caching inside OpenNext is untouched because the rewrite happens
 * after the cached HTML is served, per response, so each response
 * still gets its own unpredictable nonce.
 *
 * Remaining risk, stated plainly: wallet sign-in flows (Privy /
 * Coinbase / MetaMask / WalletConnect popups, iframes, sockets)
 * cannot be exercised from a build smoke. Their hosts are
 * enumerated below from the installed SDK bundles (including the
 * Stripe / Apple CloudKit hosts Privy's bundle references), and
 * the enforcing policy keeps report-to/report-uri, so any host the
 * enumeration missed shows up in the csp-report sink instead of
 * failing silently. connect-src https: wholesale (above) means a
 * missed API host cannot break sign-in; only a missed frame host
 * could, which is why frame-src carries the widest vendor list.
 */
export const CSP_ENFORCE = false;

/** Production Worker (worker.ts) enforces the full policy. */
export const CSP_WORKER_ENFORCE = true;

/** Response header name for the current mode. */
export function cspHeaderName(enforce: boolean = CSP_ENFORCE): string {
  return enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/**
 * Directives enforced at the Next layer, alongside its report-only
 * full policy (the Worker replaces both with the full policy in
 * production). Only directives that cannot break statically
 * rendered pages or wallet flows belong here: no script/style/
 * frame/connect sources (nonce + SDK-host dependent at this layer),
 * just the nonce-independent lockdowns.
 */
export const CSP_ENFORCING_SUBSET_DIRECTIVES = [
  ["script-src-attr", "'none'"],
  ["worker-src", "'self'", "blob:"],
  ["manifest-src", "'self'"],
  ["object-src", "'none'"],
  ["base-uri", "'self'"],
  ["frame-ancestors", "'self'"],
] as const;

export function buildEnforcingCspSubset(): string {
  return CSP_ENFORCING_SUBSET_DIRECTIVES.map((parts) => parts.join(" ")).join("; ");
}

/**
 * Response CSP headers from the Next layer for one request: the
 * full policy under the mode's header name, plus -- while the full
 * policy is report-only at this layer -- the enforcing subset under
 * Content-Security-Policy. worker.ts strips the Report-Only header
 * and replaces the subset with the full enforcing policy. When the
 * full policy itself is enforced it already contains the subset, so
 * no second header is emitted.
 */
export function cspResponseHeaders(
  policy: string,
  enforce: boolean = CSP_ENFORCE
): Array<[string, string]> {
  if (enforce) return [["Content-Security-Policy", policy]];
  return [
    ["Content-Security-Policy-Report-Only", policy],
    ["Content-Security-Policy", buildEnforcingCspSubset()],
  ];
}

/**
 * Wallet/auth origins the SDKs actually use (from the installed
 * @privy-io/react-auth, @coinbase/wallet-sdk, @metamask/connect-evm
 * and @walletconnect/universal-provider bundles):
 * - Privy: auth.privy.io (embedded-wallet iframe + auth), api.privy.io
 * - WalletConnect/Reown: relay.walletconnect.{com,org} (wss),
 *   verify/explorer-api/pulse/secure-mobile.walletconnect.*, fonts.reown.com
 * - Coinbase/Base Account: keys.coinbase.com (smart-wallet iframe),
 *   api.cdp.coinbase.com, account.base.org
 * - MetaMask: mm-sdk-relay.api.cx.metamask.io (wss), fwd.metamask.io
 * Wildcards are per-vendor registrable domains, never bare `https:`
 * for script/frame.
 */
export const CSP_SCRIPT_HOSTS = [
  "https://auth.privy.io",
  // Referenced by the installed Privy bundle (Stripe.js / CloudKit);
  // strict-dynamic already trusts scripts a nonced script loads, so
  // these are the fallback for browsers without strict-dynamic.
  "https://js.stripe.com",
  "https://cdn.apple-cloudkit.com",
  "https://*.privy.io",
  "https://*.walletconnect.com",
  "https://*.walletconnect.org",
  "https://*.reown.com",
  "https://*.coinbase.com",
  "https://*.base.org",
  "https://*.metamask.io",
] as const;

export const CSP_FRAME_HOSTS = [
  "https://auth.privy.io",
  "https://*.privy.io",
  "https://*.walletconnect.com",
  "https://*.walletconnect.org",
  "https://*.reown.com",
  "https://*.coinbase.com",
  "https://*.base.org",
  "https://*.metamask.io",
  // Privy Google sign-in can frame the account chooser in some flows;
  // enumerated rather than discovered as a production violation.
  "https://accounts.google.com",
  // Hosts referenced by the installed Privy bundle: Stripe (fiat
  // on-ramp frames) and Apple CloudKit (passkey / iCloud flows),
  // plus Apple ID for the Apple sign-in method when it is enabled.
  "https://*.stripe.com",
  "https://*.moonpay.com",
  "https://cdn.apple-cloudkit.com",
  "https://appleid.apple.com",
] as const;

/** Sockets are enumerated even though https: connect is wholesale. */
export const CSP_CONNECT_WSS_HOSTS = [
  "wss://*.privy.io",
  "wss://*.supabase.co",
  "wss://*.walletconnect.com",
  "wss://*.walletconnect.org",
  "wss://*.reown.com",
  "wss://*.coinbase.com",
  "wss://*.base.org",
  "wss://*.metamask.io",
  "wss://*.privy.systems",
] as const;

const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]{16,128}$/;

/** True for a nonce safe to embed in a header value (no injection). */
export function isValidNonce(nonce: string): boolean {
  return NONCE_PATTERN.test(nonce);
}

/**
 * Fresh per-request nonce: 16 random bytes, base64. Uses WebCrypto
 * (available in Workers, Node and browsers); never Math.random.
 */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export type CspOptions = {
  /** Per-request nonce from generateNonce(). */
  nonce: string;
  /**
   * Development only: React/Next dev tooling uses eval for error-stack
   * reconstruction. Production policy never carries 'unsafe-eval'.
   */
  dev?: boolean;
};

/** Build the full policy value for one request. Pure and deterministic. */
export function buildCspPolicy({ nonce, dev = false }: CspOptions): string {
  if (!isValidNonce(nonce)) throw new Error("Invalid CSP nonce");
  const directives: string[][] = [
    ["default-src", "'self'"],
    // 'strict-dynamic' makes modern browsers trust scripts loaded by a
    // nonced script and ignore the host allowlist; the enumerated
    // hosts remain as the fallback for browsers without strict-dynamic.
    [
      "script-src",
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(dev ? ["'unsafe-eval'"] : []),
      ...CSP_SCRIPT_HOSTS,
    ],
    // No inline event-handler attributes anywhere (React attaches
    // listeners, never onclick=); already enforced in the subset.
    ["script-src-attr", "'none'"],
    ["style-src", "'self'", "'unsafe-inline'", "https://fonts.reown.com"],
    ["img-src", "'self'", "data:", "blob:", "https:"],
    ["media-src", "'self'", "data:", "blob:", "https:"],
    ["font-src", "'self'", "data:", "https://fonts.reown.com"],
    ["connect-src", "'self'", "https:", ...CSP_CONNECT_WSS_HOSTS],
    ["frame-src", "'self'", ...CSP_FRAME_HOSTS],
    ["child-src", "'self'", "blob:"],
    ["worker-src", "'self'", "blob:"],
    ["manifest-src", "'self'"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'", "https://auth.privy.io", "https://accounts.google.com", "https://appleid.apple.com"],
    ["frame-ancestors", "'self'"],
    // Everything the policy allows is https/wss already; upgrade
    // any stray http subresource instead of blocking it outright.
    ["upgrade-insecure-requests"],
    // Reporting API (report-to, endpoint named in Reporting-Endpoints)
    // plus legacy report-uri for browsers without it.
    ["report-to", "csp"],
    ["report-uri", CSP_REPORT_PATH],
  ];
  return directives.map((parts) => parts.join(" ")).join("; ");
}

/**
 * True when a response is an HTML document the Worker should stamp
 * nonces into and enforce the full policy on. RSC payloads
 * (text/x-component), API JSON, static assets and redirects are
 * left exactly as OpenNext produced them; error pages (404/500
 * HTML) DO get the policy -- they carry the same script tags.
 */
export function isHtmlDocumentResponse(
  method: string,
  status: number,
  contentType: string | null
): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (status >= 300 && status < 400) return false;
  if (status === 204 || status === 304) return false;
  return (contentType ?? "").toLowerCase().includes("text/html");
}

/**
 * Headers for the Worker's enforcing response: a clone of the
 * upstream headers with Next's Report-Only policy removed, the
 * full policy set under Content-Security-Policy for `nonce`, the
 * report endpoint named, and content-length/etag dropped (the
 * HTMLRewriter pass changes the body, so both would be wrong).
 */
export function enforcedCspHeaders(upstream: Headers, nonce: string): Headers {
  const headers = new Headers(upstream);
  headers.delete("Content-Security-Policy-Report-Only");
  headers.set("Content-Security-Policy", buildCspPolicy({ nonce }));
  headers.set("Reporting-Endpoints", `csp="${CSP_REPORT_PATH}"`);
  headers.delete("content-length");
  headers.delete("etag");
  return headers;
}
