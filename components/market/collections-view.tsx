"use client";

/** Collections directory: search, category filter and sort over live catalog data. */

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Layers, Loader2, Plus, Search, SearchX, TriangleAlert, Users } from "lucide-react";
import { categoryIcon, CategoryIcon, EmptyState, STAT_ICONS } from "@/components/ui/market-icons";
import { useCatalog } from "@/lib/market/use-catalog";
import { compact, formatEth, listedPercentLabel, shortAddress } from "@/lib/market/format";
import { duplicateNameKeys, isRegisteredCollection } from "@/lib/search-core";
import { excludeWashSales, WASH_EXCLUSION_NOTE } from "@/lib/market/display-core";
import { useLifetimeIndex } from "@/lib/market/indexer";
import { EthIcon } from "@/components/ui/eth-icon";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { cn } from "@/lib/cn";
import { useActivityStats, statsFor } from "@/lib/market/use-activity-stats";
import { ACTIVITY_STATS_NOTE, CATALOG_SCAN_NOTE, listedPercent } from "@/lib/market/collection-stats";
import { GatewayImg } from "@/components/ui/gateway-img";
import { scanCountLabel } from "@/lib/market/structure-core";

type Sort = "listed" | "floor-asc" | "floor-desc" | "volume" | "sales" | "name";

const SORTS: { key: Sort; label: string }[] = [
  { key: "listed", label: "Most listed" },
  { key: "volume", label: "Recent volume" },
  { key: "sales", label: "Recent sales" },
  { key: "floor-asc", label: "Floor: low to high" },
  { key: "floor-desc", label: "Floor: high to low" },
  { key: "name", label: "Name" },
];

export function CollectionsView() {
  const { loading, catalog, error, stale, catalogAgeSeconds, reload } = useCatalog();
  const activityStats = useActivityStats();
  const lifetime = useLifetimeIndex();
  // Wash-excluded lifetime stats recomputed from indexed events; used
  // once the lifetime scan completes (window stats are labelled below).
  const lifetimeStats = useMemo(() => {
    const map = new Map<string, { sales: number; volumeEth: number }>();
    for (const event of excludeWashSales(lifetime.cache.events)) {
      if (event.kind !== "sale") continue;
      const key = event.itemId.slice(0, event.itemId.lastIndexOf(":")).toLowerCase();
      const row = map.get(key) ?? { sales: 0, volumeEth: 0 };
      row.sales += 1;
      if (event.priceEth !== null && Number.isFinite(event.priceEth)) row.volumeEth += event.priceEth;
      map.set(key, row);
    }
    return map;
  }, [lifetime.cache.events]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<Sort>("listed");
  const [visibleCount, setVisibleCount] = useState(36);
  const itemMaps = useMemo(() => {
    const coverByKey = new Map<string, string>();
    const sellersByKey = new Map<string, Set<string>>();
    for (const i of catalog?.items ?? []) {
      if (i.image && !coverByKey.has(i.collectionKey)) coverByKey.set(i.collectionKey, i.image);
      if ((i.listingId !== null || i.priceEth !== null || i.priceAmount) && i.seller) { const s = sellersByKey.get(i.collectionKey) ?? new Set<string>(); s.add(i.seller.toLowerCase()); sellersByKey.set(i.collectionKey, s); }
    }
    return { coverByKey, sellersByKey };
  }, [catalog]);

  const collections = useMemo(() => catalog?.collections ?? [], [catalog]);
  const duplicates = useMemo(() => duplicateNameKeys(collections), [collections]);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of collections) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
    return ["All", ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)];
  }, [collections]);

  // A category picked from an earlier catalog read can vanish on refresh;
  // reset to All instead of stranding the grid on a filter with no chip.
  if (category !== "All" && collections.length > 0 && !categories.includes(category)) {
    setCategory("All");
    setVisibleCount(36);
  }

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = collections.filter(
      (c) =>
        (category === "All" || c.category === category) &&
        (!q || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q) ||
          (c.address !== null && c.address.toLowerCase().includes(q)) ||
          (c.artist !== null && c.artist.toLowerCase() === q))
    );
    const floor = (v: number | null, fallback: number) => v ?? fallback;
    // Unknown window stats sort last, never as a measured zero.
    const descUnknownLast = (x: number | null, y: number | null) =>
      x === null && y === null ? 0 : x === null ? 1 : y === null ? -1 : y - x;
    return [...filtered].sort((a, b) => {
      if (q) {
        // Exact contract address first; among exact-name duplicates the
        // registered collection outranks an unregistered copy regardless
        // of the chosen sort (volume is washable).
        const exactA = a.address?.toLowerCase() === q;
        const exactB = b.address?.toLowerCase() === q;
        if (exactA !== exactB) return exactA ? -1 : 1;
        const nameA = a.name.trim().toLowerCase() === q;
        const nameB = b.name.trim().toLowerCase() === q;
        if (nameA && nameB && isRegisteredCollection(a) !== isRegisteredCollection(b)) {
          return isRegisteredCollection(a) ? -1 : 1;
        }
      }
      switch (sort) {
        case "volume": return descUnknownLast((lifetime.complete ? lifetimeStats.get(a.key)?.volumeEth : undefined) ?? statsFor(activityStats, a.key)?.volumeEth ?? a.volumeEth ?? null, (lifetime.complete ? lifetimeStats.get(b.key)?.volumeEth : undefined) ?? statsFor(activityStats, b.key)?.volumeEth ?? b.volumeEth ?? null) || a.name.localeCompare(b.name);
        case "sales": return descUnknownLast((lifetime.complete ? lifetimeStats.get(a.key)?.sales : undefined) ?? statsFor(activityStats, a.key)?.sales ?? null, (lifetime.complete ? lifetimeStats.get(b.key)?.sales : undefined) ?? statsFor(activityStats, b.key)?.sales ?? null) || a.name.localeCompare(b.name);
        case "floor-asc": return floor(a.floorEth, Infinity) - floor(b.floorEth, Infinity);
        case "floor-desc": return floor(b.floorEth, -Infinity) - floor(a.floorEth, -Infinity);
        case "name": return a.name.localeCompare(b.name);
        default: return b.listedCount - a.listedCount || a.name.localeCompare(b.name);
      }
    });
  }, [collections, query, category, sort, activityStats, lifetime.complete, lifetimeStats]);

  if (loading) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-8 text-[13px] text-faint" role="status">
        <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading collections from Base…
      </div>
    );
  }

  return (
    <div className="market-enter">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setVisibleCount(36); }}
            placeholder="Search by name or contract address"
            aria-label="Search collections"
            className="h-11 w-full rounded-full border border-line bg-surface pl-11 pr-4 text-[13.5px] text-paper outline-none placeholder:text-mute focus:border-line-strong"
          />
        </label>
        <label className="flex items-center gap-2 text-[12.5px] text-mute">
          <ArrowUpDown size={14} aria-hidden="true" className="text-faint" />
          Sort
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value as Sort); setVisibleCount(36); }}
            aria-label="Sort collections"
            className="h-11 rounded-full border border-line bg-surface px-4 text-[13px] text-paper outline-none focus:border-line-strong"
          >
            {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      </div>

      <div tabIndex={0} role="region" aria-label="Category" className="scrollbar-hide -mx-2 mt-2 flex gap-2 overflow-x-auto p-2 [mask-image:linear-gradient(90deg,#000_92%,transparent)]">
        {categories.map((c) => {
          const CategoryIcon = categoryIcon(c);
          return (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => { setCategory(c); setVisibleCount(36); }}
            className={cn(
              "focus-ring inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-medium transition",
              category === c
                ? "border-paper bg-paper text-ink"
                : "border-line bg-surface text-body hover:border-line-strong hover:text-paper"
            )}
          >
            <CategoryIcon size={14} aria-hidden="true" />
            {c}
          </button>
          );
        })}
      </div>

      <p className="num mt-4 flex items-center gap-1.5 text-[12px] text-faint" role="status">
        <Layers size={14} aria-hidden="true" />
        {error && !collections.length ? "Collections could not be read" : scanCountLabel(rows.length, catalog?.listingsScanBoundHit) + " of " + collections.length + " collections" + (catalog?.listingsScanBoundHit ? " (listing scan capped; floors/listings are lower bounds)" : "")}
      </p>
      <p className="mt-1 text-[11px] leading-5 text-faint">*Sellers counted in scan. {CATALOG_SCAN_NOTE} {ACTIVITY_STATS_NOTE}{stale && catalogAgeSeconds !== null ? " Shown catalog was read " + Math.max(1, catalogAgeSeconds ?? 1) + "s ago and is revalidating." : ""}{catalog?.listingsScanBoundHit ? " The listing scan hit its safety bound; older active listings may be missing." : ""} {lifetime.complete ? WASH_EXCLUSION_NOTE : "Recent-window volume/sales may include self-sales until the lifetime scan completes."}</p>
      {error && collections.length ? (
        <p role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-gold">
          <span className="min-w-0 flex-1">Catalog refresh issue: {error} Showing the last read catalog.</span>
          <button type="button" onClick={reload} className="btn-secondary px-3 text-[12px]">Retry</button>
        </p>
      ) : null}

      {error && !collections.length ? (
        <p role="alert" className="mt-4 flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-5 py-6 text-[13px] leading-6 text-mute">
          <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0" />
          <span className="min-w-0 flex-1">{error} Collections are unavailable until the Base read succeeds.</span><button type="button" onClick={reload} className="btn-secondary shrink-0 px-3 text-[12px]">Retry</button>
        </p>
      ) : !rows.length ? (
        <EmptyState icon={SearchX} className="mt-4 rounded-2xl border border-dashed border-line-strong p-10">
          <h2 className="mt-4 text-[18px]">{collections.length ? "No collections match." : "No collections registered yet."}</h2>
          <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-6 text-mute">
            {collections.length
              ? "Try a different search or category."
              : "The first collection registered on Base appears here automatically."}
          </p>
          <Link href="/launch" className="btn btn-light mt-5 h-10 px-5 text-[13px]"><Plus size={14} aria-hidden="true" />Create a collection</Link>
        </EmptyState>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.slice(0, visibleCount).map((row) => {
            const cover = row.coverImage ?? itemMaps.coverByKey.get(row.key) ?? null;
            const href = row.address ? "/collections/" + row.address + "/" : "/explore/?q=" + encodeURIComponent(row.name);
            const stats = statsFor(activityStats, row.key);
            const lifetimeRow = lifetime.complete ? lifetimeStats.get(row.key) : undefined;
            const volume = lifetimeRow?.volumeEth ?? stats?.volumeEth ?? row.volumeEth ?? null;
            const sales = lifetimeRow?.sales ?? stats?.sales ?? null;
            const listedPct = listedPercent(row.listedCount, row.itemCount);
            return (
              <Link key={row.key} href={href} className="lift group overflow-hidden rounded-2xl border border-line bg-surface focus-ring">
                <div className="relative aspect-[16/9] overflow-hidden bg-surface-2">
                  {cover ? (
                    <GatewayImg src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" />
                  ) : (
                    <ArtworkUnavailable label={row.name} />
                  )}
                </div>
                <div className="p-4 pt-0">
                  <div className="relative z-10 -mt-7 mb-2 size-14 overflow-hidden rounded-xl border-4 border-surface bg-surface-2">
                    {cover ? (
                      <GatewayImg src={cover} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center text-[16px] font-semibold uppercase text-paper">{row.name.slice(0, 1)}</span>
                    )}
                  </div>
                  <p title={row.name} className="flex items-center gap-1.5 text-[15px] font-semibold text-paper">
                    <span className="truncate">{row.name}</span>
                    {duplicates.has(row.key.toLowerCase()) ? <span className="inline-flex shrink-0 items-center gap-1 border border-line-strong px-1.5 py-0.5 text-[9.5px] uppercase tracking-[.1em] text-gold"><TriangleAlert size={11} aria-hidden="true" />Duplicate name</span> : null}
                  </p>
                  <p className="num mt-0.5 truncate font-mono text-[11px] text-faint">
                    {row.address ? shortAddress(row.address) : row.key.slice(0, 10) + "…"}
                    {isRegisteredCollection(row) ? " · Registered" + (row.artist ? " by " + shortAddress(row.artist) : "") : " · Unregistered contract"}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-faint">
                    <CategoryIcon category={row.category} size={14} className="shrink-0" />
                    <span className="truncate">{row.category}</span>
                    {row.itemCount !== null ? <span className="num inline-flex shrink-0 items-center gap-1">· <STAT_ICONS.items size={12} aria-hidden="true" />{compact(row.itemCount)} items</span> : null}
                    {row.ownerCount !== null ? <span className="num inline-flex shrink-0 items-center gap-1">· <Users size={14} aria-hidden="true" />{compact(row.ownerCount)} owners</span> : null}
                  </p>
                  <dl className="mt-4 grid grid-cols-3 gap-x-2 gap-y-3 border-t border-line pt-3 text-center">
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.floor size={12} aria-hidden="true" />Floor</dt>
                      <dd className="num mt-1 flex items-center justify-center gap-1 text-[12.5px] font-semibold text-paper">
                        {row.floorEth === null ? "—" : <><EthIcon size={11} />{formatEth(row.floorEth)} ETH</>}
                      </dd>
                    </div>
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.items size={12} aria-hidden="true" />Items</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{row.itemCount === null ? "—" : compact(row.itemCount)}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.owners size={12} aria-hidden="true" />Sellers*</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{compact(itemMaps.sellersByKey.get(row.key)?.size ?? 0)}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.volume size={12} aria-hidden="true" />Volume</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{volume === null ? "—" : formatEth(volume)}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.sales size={12} aria-hidden="true" />Sales</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{sales === null ? "—" : compact(sales)}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-[.1em] text-faint"><STAT_ICONS.listed size={12} aria-hidden="true" />Listed</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">
                        {compact(row.listedCount)}
                        {listedPct !== null ? <span className="text-faint"> · {listedPercentLabel(listedPct)}</span> : null}
                      </dd>
                    </div>
                  </dl>
                </div>
              </Link>
            );
          })}
        </div>
      )}
      {rows.length > visibleCount ? (
        <div className="mt-6 text-center"><button type="button" onClick={() => setVisibleCount((c) => c + 36)} className="btn-secondary px-5 text-[12.5px]">Show more collections ({rows.length - visibleCount} more)</button></div>
      ) : null}
    </div>
  );
}
