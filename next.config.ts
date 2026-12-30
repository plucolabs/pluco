import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  // Server-rendered Next.js app (deployed to Cloudflare Workers via OpenNext;
  // see docs/hosting.md). No static export: routes render on the server with
  // ISR caching, and dynamic item/collection/profile pages exist.
  images: { unoptimized: true },
  // @base-org/account (Coinbase's Base Account SDK) is not a direct
  // dependency: it arrives transitively via @privy-io/react-auth and via
  // @reown/appkit-utils under the WalletConnect provider. Keep it external
  // so Next does not bundle that browser-oriented SDK into the server /
  // Workers bundle. Removing this is untested against the OpenNext build;
  // do not drop it without a full build:workers + sign-in check.
  serverExternalPackages: ["@base-org/account"],
  trailingSlash: true,
  poweredByHeader: false,
  compress: true,
  async headers() {
    // Report-Only for now: wallet SDKs (Privy, Coinbase, MetaMask,
    // WalletConnect) open popups/iframes and sockets to their own origins,
    // and artwork media can come from arbitrary HTTPS/IPFS gateways.
    // connect-src therefore allows https: wholesale, like img-src/media-src:
    // token/collection metadata JSON is fetched from arbitrary creator
    // hosts (lib/collection-metadata.ts, lib/metadata-validation.ts,
    // lib/market/*), and NEXT_PUBLIC_BASE_RPC_URL may point at any custom
    // HTTPS RPC — an enumerated host list would break both if this policy
    // were ever enforced, and would only produce report noise until then.
    // Honest limit: with https: in connect-src/img-src/media-src, this CSP
    // is not an exfiltration boundary; its value is restricting script,
    // frame, object, base-uri and form-action origins. The named wss:
    // origins are the sockets the SDKs actually open (Privy, Supabase
    // realtime, WalletConnect relay, Coinbase, MetaMask) — a custom
    // ws/wss RPC would need adding here explicitly. Do not switch this to
    // the enforcing header without checking reports against every sign-in
    // and wallet flow first.
    const cspReportOnly = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://auth.privy.io https://*.privy.io https://*.walletconnect.com https://*.walletconnect.org https://*.coinbase.com https://*.metamask.io",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss://*.privy.io wss://*.supabase.co wss://*.walletconnect.com wss://*.walletconnect.org wss://*.coinbase.com wss://*.metamask.io",
      "frame-src 'self' https://auth.privy.io https://*.privy.io https://*.coinbase.com https://*.walletconnect.com https://*.walletconnect.org https://*.metamask.io",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https://auth.privy.io",
      "frame-ancestors 'self'",
      // Reports go to the in-app sink (app/api/csp-report), which logs
      // only directive + disposition. report-to is the Reporting API
      // path; report-uri covers browsers without it. Trailing slash
      // matches trailingSlash routing so reports are not redirected.
      "report-to csp",
      "report-uri /api/csp-report/",
    ].join("; ");
    return [
      {
        // Keep in sync with public/_headers: the runtime config and the
        // contract artifact (bytecode/ABI the launch and mint flows fetch
        // before signing) must never be served from a stale cache.
        source: "/config.json",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/contracts/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        // Unhashed static marks (chain logos, PWA manifest): a week /
        // a day instead of revalidating every visit. Rename the file
        // to bust the cache when a mark changes. Mirror of _headers.
        source: "/chains/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          // allow-popups (not plain same-origin) so Privy/Google sign-in and
          // wallet popups keep their opener link and can post back.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
          { key: "Reporting-Endpoints", value: 'csp="/api/csp-report/"' },
        ],
      },
    ];
  },
  basePath,
  assetPrefix: basePath || undefined,
};

export default nextConfig;
