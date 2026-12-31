import type { MetadataRoute } from "next";
import { readAllRegistry } from "@/lib/onchain";
import { SITE_ORIGIN, guardedRead } from "@/lib/seo";
import { CURATED_TOKENS, tokenPagePath } from "@/lib/tokens";

// Not force-static: registered collection pages come from the onchain
// registry at request time. Revalidation keeps that to one registry read
// per hour instead of one per crawler hit (OpenNext/Workers ISR).
export const revalidate = 3600;

const base = SITE_ORIGIN;

/** Cap on collection URLs per sitemap, so a huge registry cannot bloat it. */
const MAX_COLLECTION_URLS = 500;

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
  { path: "/contact", priority: 0.4 },
  { path: "/legal", priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // No lastModified or changeFrequency for the static routes: these pages
  // render live onchain data, so a build-time timestamp or a guessed update
  // cadence would be a fabricated freshness claim.
  const entries: MetadataRoute.Sitemap = routes.map(({ path, priority }) => ({
    // The Worker serves the trailing-slash form directly (trailingSlash is
    // on; the bare path redirects to it), so emit that canonical form.
    url: path === "/" ? `${base}/` : `${base}${path}/`,
    priority,
  }));

  // Curated token data pages (live price/chart/swap per token).
  for (const token of CURATED_TOKENS) {
    entries.push({ url: `${base}${tokenPagePath(token)}`, priority: 0.6 });
  }

  // Registered collection pages, read from the registry and time-boxed.
  // Any failure (timeout, RPC error, registry unconfigured) falls back to
  // the static routes alone — a partial sitemap beats a broken one.
  // Delisted (inactive) collections are excluded, and the list is capped
  // at MAX_COLLECTION_URLS entries.
  // Read only enough registry rows to fill the cap: paging the whole
  // registry to emit at most MAX_COLLECTION_URLS URLs is unbounded RPC
  // work per sitemap regeneration as the registry grows. (Inactive /
  // duplicate rows inside that window simply yield fewer URLs; the
  // cap is a maximum, not a quota to backfill from deeper pages.)
  const registry = await guardedRead(readAllRegistry(48, MAX_COLLECTION_URLS), 5000);
  if (registry && !registry.error && registry.configured) {
    const seen = new Set<string>();
    for (const collection of registry.data) {
      if (seen.size >= MAX_COLLECTION_URLS) break;
      const address = collection.address?.trim();
      if (!collection.active || !address || !/^0x[a-fA-F0-9]{40}$/.test(address)) continue;
      const key = address.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        url: `${base}/collections/${key}/`, // canonical lowercase form
        priority: 0.6,
        // registeredAt is the real onchain registration time; omit it when
        // the registry did not report a usable one.
        ...(collection.registeredAt > 0 && collection.registeredAt <= Date.now()/1000
          ? { lastModified: new Date(collection.registeredAt * 1000) }
          : {}),
      });
    }
  }

  return entries;
}
