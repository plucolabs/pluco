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
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        ],
      },
    ];
  },
  basePath,
  assetPrefix: basePath || undefined,
};

export default nextConfig;
