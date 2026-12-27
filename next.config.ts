import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  // Server-rendered Next.js app (deployed to Cloudflare Workers via OpenNext;
  // see docs/hosting.md). No static export: routes render on the server with
  // ISR caching, and dynamic item/collection/profile pages exist.
  images: { unoptimized: true },
  serverExternalPackages: ["@base-org/account"],
  trailingSlash: true,
  poweredByHeader: false,
  compress: true,
  async headers() {
    // Report-Only for now: wallet SDKs (Privy, Coinbase, MetaMask,
    // WalletConnect) open popups/iframes and sockets to their own origins,
    // and artwork media can come from arbitrary HTTPS/IPFS gateways. The
    // policy below names the origins the app actually uses (Base RPCs,
    // Supabase, CoinGecko, DexScreener, LI.FI) so violations surface in the
    // console before anything is enforced. Do not switch this to the
    // enforcing header without checking reports against every sign-in and
    // wallet flow first.
    const cspReportOnly = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://auth.privy.io https://*.privy.io https://*.walletconnect.com https://*.walletconnect.org https://*.coinbase.com https://*.metamask.io",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.privy.io wss://*.privy.io https://*.supabase.co wss://*.supabase.co https://mainnet.base.org https://base.drpc.org https://base-rpc.publicnode.com https://ethereum-rpc.publicnode.com https://rpc.mainnet.chain.robinhood.com https://*.walletconnect.com wss://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.org https://*.coinbase.com wss://*.coinbase.com https://*.metamask.io wss://*.metamask.io https://api.coingecko.com https://api.dexscreener.com https://li.quest https://*.li.fi https://ipfs.io https://*.ipfs.io https://gateway.lighthouse.storage https://ipfs.filebase.io https://arweave.net https://*.arweave.net https://4everland.io https://*.4everland.io https://basescan.org",
      "frame-src 'self' https://auth.privy.io https://*.privy.io https://*.coinbase.com https://*.walletconnect.com https://*.walletconnect.org https://*.metamask.io",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https://auth.privy.io",
      "frame-ancestors 'self'",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          // allow-popups (not plain same-origin) so Privy/Google sign-in and
          // wallet popups keep their opener link and can post back.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
        ],
      },
    ];
  },
  basePath,
  assetPrefix: basePath || undefined,
};

export default nextConfig;
