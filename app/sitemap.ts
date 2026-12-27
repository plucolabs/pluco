import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const base = "https://pluco.vectolith.workers.dev";

// Public content routes only. Account, wallet and transactional routes
// (/app, /wallet, /profile, /launch, /mint, /sell, /studio, /claims) and the
// legacy view routes are excluded and disallowed in robots.ts.
const routes: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/explore", priority: 0.9 },
  { path: "/collections", priority: 0.9 },
  { path: "/collections/aeryn", priority: 0.5 },
  { path: "/marketplace", priority: 0.9 },
  { path: "/trade", priority: 0.8 },
  { path: "/creators", priority: 0.8 },
  { path: "/rankings", priority: 0.7 },
  { path: "/activity", priority: 0.7 },
  { path: "/about", priority: 0.6 },
  { path: "/verification", priority: 0.6 },
  { path: "/protocol", priority: 0.6 },
  { path: "/docs", priority: 0.6 },
  { path: "/brand", priority: 0.5 },
  { path: "/community", priority: 0.5 },
  { path: "/connect", priority: 0.5 },
  { path: "/contact", priority: 0.4 },
  { path: "/legal", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  // No lastModified or changeFrequency: these pages render live onchain
  // data, so a build-time timestamp or a guessed update cadence would be a
  // fabricated freshness claim.
  return routes.map(({ path, priority }) => ({
    // The Worker serves the trailing-slash form directly (trailingSlash is
    // on; the bare path redirects to it), so emit that canonical form.
    url: path === "/" ? `${base}/` : `${base}${path}/`,
    priority,
  }));
}
