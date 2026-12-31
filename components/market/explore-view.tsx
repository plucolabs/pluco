"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Flame, Info, Landmark, Layers, LayoutGrid, ListChecks, Loader2, RotateCcw, SearchX, ShoppingBag, Sparkles, Store, Tag, TriangleAlert, Trophy } from "lucide-react";
import { EmptyState } from "@/components/ui/market-icons";
import { ActiveChips, FilterRail } from "@/components/market/filter-rail";
import { CollectionCard } from "@/components/market/collection-card";
import { ItemGrid } from "@/components/market/item-card";
import { Toolbar } from "@/components/market/toolbar";
import dynamic from "next/dynamic";
// Sweep (write path, ethers) loads only once items are selected.
const SweepTray = dynamic(
  () => import("@/components/market/sweep-tray").then((m) => m.SweepTray),
  { ssr: false },
);
import { useDialog } from "@/components/ui/use-dialog";
import { useWallet } from "@/components/account/wallet-provider";
import { applyFilters, defaultFilters, priceExtent, traitFacets } from "@/lib/market/filters";
import { compact, formatEth } from "@/lib/market/format";
import { FilterState } from "@/lib/market/types";
import { useCatalog } from "@/lib/market/use-catalog";
import { ACTIVITY_STATS_NOTE, CATALOG_SCAN_NOTE } from "@/lib/market/collection-stats";
import { useActivityStats, statsFor } from "@/lib/market/use-activity-stats";
import { catalogCountDisplay, scanCountLabel } from "@/lib/market/structure-core";

const PAGE_SIZE = 36;

export function ExploreView({ initialQuery = "" }: { initialQuery?: string }) {
  const { account } = useWallet();
  const { loading, catalog, error, stale, catalogAgeSeconds, reload } = useCatalog();
  const activityStats = useActivityStats();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const [filters, setFilters] = useState<FilterState>({ ...defaultFilters(), query: initialQuery || urlQuery });
  // Navbar search pushes /explore/?q=… without remounting this view when the
  // user is already on /explore, so follow later ?q= changes. Typing in the
  // toolbar does not touch the URL, so it is never overwritten by this sync.
  const [syncedUrlQuery, setSyncedUrlQuery] = useState(urlQuery);
  if (syncedUrlQuery !== urlQuery) {
    setSyncedUrlQuery(urlQuery);
    setFilters((current) => (current.query === urlQuery ? current : { ...current, query: urlQuery }));
  }
  // The visible window is tied to the filter object it was opened for, so any
  // filter change starts a fresh page without an effect resetting state.
  const [visibleState, setVisibleState] = useState({ filters, count: PAGE_SIZE });
  if (visibleState.filters !== filters) setVisibleState({ filters, count: PAGE_SIZE });
  const visible = visibleState.count;
  const setVisible = (count: number) => setVisibleState({ filters, count });
  const [railOpen, setRailOpen] = useState(false);
  // Below lg the filter rail is a modal overlay; at lg it is a static rail,
  // so dialog semantics/focus trap/scroll lock apply only while the
  // overlay presentation is actually on screen.
  const railRef = useRef<HTMLDivElement>(null);
  const belowLg = useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(max-width: 1023px)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(max-width: 1023px)").matches,
    () => false,
  );
  const railOverlay = railOpen && belowLg;
  useDialog({ open: railOverlay, onClose: () => setRailOpen(false), containerRef: railRef });
  const [basket, setBasket] = useState<string[]>([]);

  const items = useMemo(() => catalog?.items ?? [], [catalog]);
  const collections = useMemo(() => catalog?.collections ?? [], [catalog]);

  // Facets are built from everything, not the filtered set, so the rail never
  // collapses to a single option after the first click.
  const facets = useMemo(() => traitFacets(items, 8), [items]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    return [...counts.entries()]
      .map(([key, count]) => ({ key, label: key, count }))
      .sort((a, b) => b.count - a.count);
  }, [items]);

  const collectionOptions = useMemo(
    () =>
      collections
        .map((collection) => ({ key: collection.key, label: collection.name, count: items.filter((item) => item.collectionKey === collection.key).length }))
        .filter((option) => option.count > 0)
        .sort((a, b) => b.count - a.count),
    [collections, items]
  );

  const floors = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const collection of collections.slice(0, 8)) map.set(collection.name, collection.floorEth);
    return map;
  }, [collections]);

  // Prune selections the refreshed catalog no longer offers (a category,
  // collection or trait value that vanished would otherwise filter the
  // grid to empty with its chip gone from the rail).
  if (items.length > 0) {
    const liveCategories = new Set(categoryOptions.map((option) => option.key));
    const liveCollections = new Set(collectionOptions.map((option) => option.key));
    // (Trait facets are top-N truncated, so a selected trait outside the
    // facet list is not stale — its chip still clears it. Categories and
    // collections are complete lists, so absence there is real.)
    const categories = filters.categories.filter((key) => liveCategories.has(key));
    const selectedCollections = filters.collections.filter((key) => liveCollections.has(key));
    if (
      categories.length !== filters.categories.length ||
      selectedCollections.length !== filters.collections.length
    ) {
      setFilters({ ...filters, categories, collections: selectedCollections });
    }
  }

  const filtered = useMemo(() => applyFilters(items, filters), [items, filters]);
  const extent = useMemo(() => priceExtent(items), [items]);
  // Basket holds every selected item, even ones the current filters hide.
  const selected = useMemo(() => items.filter((item) => basket.includes(item.id)), [items, basket]);

  function toggleBasket(id: string) {
    setBasket((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

      const listedCount = items.filter((item) => item.listingId !== null || item.priceEth !== null || item.priceAmount).length;
      const registeredCount = catalog?.registeredCollections ?? null;
      const trending = useMemo(
        () =>
          [...collections]
            .filter((collection) => collection.listedCount > 0)
            .sort((a, b) => {
              const volumeA = statsFor(activityStats, a.key)?.volumeEth ?? a.volumeEth ?? null;
              const volumeB = statsFor(activityStats, b.key)?.volumeEth ?? b.volumeEth ?? null;
              const byVolume = volumeA === null && volumeB === null ? 0 : volumeA === null ? 1 : volumeB === null ? -1 : volumeB - volumeA;
              return byVolume || b.listedCount - a.listedCount || a.name.localeCompare(b.name);
            })
            .slice(0, 6),
        [collections, activityStats]
      );

  if (loading) {
    return (
      <div className="flex items-center gap-3 border border-line bg-surface px-5 py-4 text-[13px] text-faint">
        <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading the market from Base…
      </div>
    );
  }

  return (
    <div className={"market-enter " + (selected.length ? "pb-[380px] lg:pb-20" : "pb-20")}>
          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: "Listed in scan", value: catalogCountDisplay({ loading, sourceFailed: Boolean(catalog?.listingsError ?? error), hasUsableData: items.length > 0, count: listedCount, scanBoundHit: catalog?.listingsScanBoundHit || catalog?.listingsPartial }), icon: ListChecks },
              { label: "Lowest ask in scan", value: extent ? formatEth(extent.min) + " ETH" : "—", icon: Tag },
              { label: "Collections in catalog", value: catalogCountDisplay({ loading, sourceFailed: Boolean(catalog?.registryError ?? error), hasUsableData: collections.length > 0, count: collections.length }), icon: Layers },
              { label: "Registered collections", value: registeredCount === null || (catalog?.registryError && !collections.length) ? "—" : compact(registeredCount), icon: Landmark },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="rounded-xl border border-line bg-surface px-3 py-2.5">
                <p className="flex min-h-[28px] items-start gap-1.5 text-[11px] leading-4 text-faint"><Icon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />{label}</p>
                <p className="num mt-0.5 text-[16px] font-semibold text-paper">{value}</p>
              </div>
            ))}
          </div>
          <p className="-mt-3 mb-5 text-[11px] leading-5 text-faint">{CATALOG_SCAN_NOTE}{stale && catalogAgeSeconds !== null ? " Shown catalog was read " + Math.max(1, catalogAgeSeconds ?? 1) + "s ago and is revalidating." : ""}</p>

          {trending.length ? (
            <section className="mb-6">
              <div className="mb-2.5 flex items-end justify-between gap-4">
                    <div>
                      <h2 className="flex items-center gap-2 text-[16px] sm:text-[18px]"><Flame size={18} aria-hidden="true" className="text-mute" />Trending collections</h2>
                      <p className="mt-1 text-[11px] leading-5 text-faint">Ranked by sale volume in the recent activity window, then listed count. {ACTIVITY_STATS_NOTE}</p>
                    </div>
                    <Link href="/rankings" className="link-underline inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[12px] text-mute hover:text-paper"><Trophy size={14} aria-hidden="true" />All rankings</Link>
                  </div>
                  <div className="grid gap-2 lg:grid-cols-2">
                {trending.map((collection) => (
                  <CollectionCard key={collection.key} collection={collection} />
                ))}
              </div>
            </section>
          ) : null}

          {error ? (
                <p role="alert" className="mb-5 flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[12.5px] text-gold">
          <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">{error} {items.length ? "Showing the last read catalog." : "Live inventory is unavailable until the Base read succeeds."} No sample inventory is substituted.</span><button type="button" onClick={reload} className="btn-secondary shrink-0 px-3 text-[12px]">Retry</button>
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {/* The catalog holds listed items only, so "All" and "Buy now" would be
            the same set; one honest label instead of two identical tabs. */}
        <span className="inline-flex items-center gap-1.5 rounded-full bg-paper px-3.5 py-1.5 text-[12px] font-semibold text-ink">
          <ShoppingBag size={14} aria-hidden="true" /> Listed
          <span className="num font-normal opacity-70" title={catalog?.listingsScanBoundHit ? "Capped scan — more listings may exist" : undefined}>{scanCountLabel(items.length, catalog?.listingsScanBoundHit)}</span>
        </span>
        <span className="text-[11.5px] text-faint">Listed items only, from the catalog scan — unlisted tokens are not in this catalog{catalog?.listingsScanBoundHit ? ", and the scan hit its cap so older listings may be missing" : ""}.</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[208px_minmax(0,1fr)]">
        {railOpen ? (
          <button type="button" aria-label="Close filters" onClick={() => setRailOpen(false)} className="fixed inset-0 z-[94] cursor-default bg-black/65 lg:hidden" />
        ) : null}
        <div ref={railRef} tabIndex={railOverlay ? -1 : undefined} role={railOverlay ? "dialog" : undefined} aria-modal={railOverlay || undefined} aria-label={railOverlay ? "Explore filters" : undefined} className={(railOpen ? "fixed inset-x-3 top-[60px] bottom-3 z-[95] overflow-y-auto overscroll-contain rounded-2xl bg-ink p-3 shadow-2xl outline-none lg:static lg:overflow-visible lg:bg-transparent lg:p-0 lg:shadow-none" : "hidden lg:block")}>
          <button type="button" onClick={() => setRailOpen(false)} className="btn btn-light mb-3 w-full text-[12.5px] lg:hidden">Show {filtered.length} items</button>
          <p className="mb-3 text-[11px] leading-5 text-faint">
            Trait filters pool traits across listed collections, showing the top 8 values per trait.
            Rarity rank is among listed items in the same collection, not the whole supply.
          </p>
          <FilterRail
            filters={filters}
            onChange={setFilters}
            categories={categoryOptions}
            collections={collectionOptions}
            facets={facets}
            floorByCollection={floors}
          />
        </div>

        <div className="min-w-0">
          <Toolbar
            query={filters.query}
            onQuery={(query) => setFilters({ ...filters, query })}
            sort={filters.sort}
            onSort={(sort) => setFilters({ ...filters, sort })}
            resultCount={filtered.length}
            totalCount={items.length}
            filtersOpen={railOpen}
            onToggleFilters={() => setRailOpen(!railOpen)}
          />

          <div className="pt-2">
            <ActiveChips filters={filters} onChange={setFilters} />
          </div>

          {items.length === 0 ? (
                <EmptyState icon={Store} className="mt-6 items-start rounded-2xl border border-line bg-surface p-10 text-left">
                  <p className="eyebrow mt-4">Live marketplace</p>
              <h2 className="mt-3 text-[18px]">{error ? "Listings could not be read from Base." : "No active listings on Base yet."}</h2>
              <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-mute">{error ? "The marketplace read failed, so whether listings exist is unknown — this is not an empty market. Retry in a moment. " + error : "PLUCO only shows listings read from the deployed marketplace contract. No sample tokens, prices or seller wallets are substituted."}</p>
              <div className="mt-5 flex flex-wrap gap-3"><Link href="/collections" className="btn btn-secondary text-[12px]"><LayoutGrid size={14} aria-hidden="true" />Browse collections</Link><Link href="/mint" className="btn text-[12px]"><Sparkles size={14} aria-hidden="true" />Mint a piece</Link></div>
            </EmptyState>
          ) : filtered.length === 0 ? (
                <EmptyState icon={SearchX} className="mt-6 items-start rounded-2xl border border-line bg-surface p-10 text-left">
                  <p className="eyebrow mt-4">Nothing matches</p>
              <h2 className="mt-3 text-[18px]">No items for this combination.</h2>
              <p className="mt-2 max-w-[420px] text-[13px] leading-6 text-mute">Loosen a filter or clear the search. Floors and listings update as sellers change them on Base.</p>
              <button type="button" onClick={() => setFilters(defaultFilters())} className="btn btn-secondary mt-5 text-[12px]"><RotateCcw size={14} aria-hidden="true" />Reset filters</button>
            </EmptyState>
          ) : (
            <>
              <div className="mt-4">
                <ItemGrid items={filtered.slice(0, visible)} selectedIds={new Set(basket)} onSelect={toggleBasket} />
              </div>
              {visible < filtered.length ? (
                <div className="mt-6 flex items-center justify-center">
                  <button type="button" onClick={() => setVisible(visible + PAGE_SIZE)} className="btn btn-secondary text-[12px]">
                    <ChevronDown size={14} aria-hidden="true" />
                    Load {Math.min(PAGE_SIZE, filtered.length - visible)} more
                  </button>
                </div>
              ) : null}
            </>
          )}

          <p className="mt-6 flex items-center gap-2 text-[11px] leading-5 text-faint">
            <Info size={14} aria-hidden="true" className="shrink-0" />
            Only active listings read from Base are shown; a listing does not by itself prove registry status. Historical sales and offers are not fabricated.
            <Link href="/collections" className="link-underline inline-flex min-h-11 shrink-0 items-center gap-1 text-mute"><LayoutGrid size={14} aria-hidden="true" />Collections</Link>
          </p>
        </div>
      </div>

      {selected.length ? <SweepTray items={selected} account={account} onClear={() => setBasket([])} onRemove={(id) => setBasket((current) => current.filter((value) => value !== id))} /> : null}
    </div>
  );
}
