import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const base = "https://pluco.vectolith.workers.dev";

const routes: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/explore", priority: 0.9 },
  { path: "/collections", priority: 0.9 },
  { path: "/marketplace", priority: 0.9 },
  { path: "/trade", priority: 0.8 },
  { path: "/activity", priority: 0.7 },
  { path: "/rankings", priority: 0.7 },
  { path: "/creators", priority: 0.8 },
  { path: "/mint", priority: 0.8 },
  { path: "/sell", priority: 0.7 },
  { path: "/launch", priority: 0.7 },
  { path: "/studio", priority: 0.7 },
  { path: "/claims", priority: 0.6 },
  { path: "/connect", priority: 0.6 },
  { path: "/verification", priority: 0.6 },
  { path: "/protocol", priority: 0.6 },
  { path: "/docs", priority: 0.5 },
  { path: "/community", priority: 0.5 },
  { path: "/about", priority: 0.5 },
  { path: "/contact", priority: 0.4 },
  { path: "/legal", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return routes.map(({ path, priority }) => ({
    // Cloudflare Pages serves the trailing-slash form directly (the bare path
    // 308-redirects to it), so emit the canonical host form per route.
    url: path === "/" ? `${base}/` : `${base}${path}/`,
    lastModified: new Date(),
    changeFrequency: "weekly",
    priority,
  }));
}
