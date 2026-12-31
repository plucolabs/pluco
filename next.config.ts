import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  // Server-rendered Next.js app (deployed to Cloudflare Workers via OpenNext;
  // see docs/hosting.md). No static export: routes render on the server with
  // ISR caching, and dynamic item/collection/profile pages exist.
  // Image resizing stays off, deliberately: artwork is served by
  // arbitrary creator/IPFS-gateway hosts (GatewayImg walks gateways
  // client-side), so next/image optimization would need
  // remotePatterns "**" and turn the Worker into an open image
  // proxy for any URL, plus a Cloudflare Images binding this
  // workers.dev deployment does not have configured. Local marks
  // and token icons are already small sized WebP/PNG files, and
  // GatewayImg defaults to lazy/async decoding, so the remaining
  // cost is full-size creator artwork -- accepted until a custom
  // domain + Images binding can resize only PLUCO's own uploads.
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
    // Content-Security-Policy is NOT set here: proxy.ts builds it per
    // request with a fresh nonce (lib/csp.ts) and sets it on document
    // responses. A second static policy here would be intersected
    // with the nonce policy by browsers and break strict-dynamic.
    // Reporting-Endpoints stays here so API/static responses also name
    // the report sink; proxy.ts sets the same header on documents.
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
          { key: "Reporting-Endpoints", value: 'csp="/api/csp-report/"' },
        ],
      },
    ];
  },
  basePath,
  assetPrefix: basePath || undefined,
};

export default nextConfig;
