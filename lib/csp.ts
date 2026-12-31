/**
 * Content-Security-Policy, as a pure policy builder (no Next.js imports,
 * so tests/csp.test.mjs can import it directly). proxy.ts — Next 16's
 * renamed middleware — generates a fresh nonce per request, asks this
 * module for the policy, and sets it on the request (so Next stamps the
 * nonce onto its own inline/framework scripts) and on the response.
 *
 * Enforcement decision (2026-12-31 comb): the FULL policy is
 * REPORT-ONLY (see CSP_ENFORCE below for the exact blocker), but a
 * safe SUBSET is enforced today via a second header
 * (buildEnforcingCspSubset): object-src/base-uri/frame-ancestors do
 * not depend on nonces, static rendering or wallet SDK hosts, so
 * there is no reason to leave them report-only. The policy itself is
 * the enforcing
 * policy we intend to ship: nonce + 'strict-dynamic' for scripts, no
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
 * Whether proxy.ts sends the enforcing header or Report-Only.
 *
 * Blocker for enforcement (measured 2026-12-31 against a production
 * build + `next start` smoke): a per-request nonce only works on
 * dynamically rendered pages. Next stamps the nonce during SSR from
 * the request CSP header; statically prerendered and ISR-cached
 * pages (the bulk of this app, including collections/items on ISR)
 * are baked without any nonce. On the prerendered home page the
 * response carried a fresh header nonce while 0 of its 39 <script>
 * tags (20 of them inline) carried that nonce, and ISR cache HITs
 * likewise pair a fresh nonce with nonce-less baked HTML. An
 * enforcing nonce/'strict-dynamic' policy would therefore block
 * Next's own bootstrap scripts on every cached page — a blank/
 * broken site, not a hardening. Forcing every page
 * dynamic to satisfy the nonce would delete static/ISR caching
 * site-wide. Wallet sign-in flows (Privy/Coinbase/MetaMask/
 * WalletConnect popups, iframes, sockets) also cannot be exercised
 * from a build smoke; their hosts are enumerated below from the SDK
 * bundles, but only live report data proves the list complete.
 *
 * Flip to true only when either (a) pages move to dynamic rendering
 * (or hash/SRI-based script allowance) AND report data from real
 * sign-in/wallet traffic shows no script-src/frame-src violations,
 * or (b) the policy drops the nonce for a hash-based script-src.
 * Until then Report-Only with a real per-request nonce still gives
 * the violation signal with zero breakage risk.
 */
export const CSP_ENFORCE = false;

/** Response header name for the current mode. */
export function cspHeaderName(enforce: boolean = CSP_ENFORCE): string {
  return enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/**
 * Directives enforced NOW, alongside the report-only full policy.
 * Only directives that cannot break statically rendered pages or
 * wallet flows belong here: no script/style/frame/connect sources
 * (nonce + SDK-host dependent, still report-only per the blocker
 * above), just the nonce-independent lockdowns. form-action is
 * deliberately excluded: wallet/auth redirects are exactly the flows
 * report data has not yet proven complete.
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
 * Response CSP headers for one request: the full policy under the
 * mode's header name, plus -- while the full policy is report-only --
 * the enforcing subset under Content-Security-Policy. When the full
 * policy itself is enforced it already contains the subset, so no
 * second header is emitted.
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
    ["form-action", "'self'", "https://auth.privy.io", "https://accounts.google.com"],
    ["frame-ancestors", "'self'"],
    // Reporting API (report-to, endpoint named in Reporting-Endpoints)
    // plus legacy report-uri for browsers without it.
    ["report-to", "csp"],
    ["report-uri", CSP_REPORT_PATH],
  ];
  return directives.map((parts) => parts.join(" ")).join("; ");
}
