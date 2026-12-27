"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Flame, Info, Landmark, Layers, LayoutGrid, ListChecks, Loader2, RotateCcw, SearchX, ShoppingBag, Sparkles, Store, Tag, TriangleAlert, Trophy } from "lucide-react";
import { EmptyState } from "@/components/ui/market-icons";
import { ActiveChips, FilterRail } from "@/components/market/filter-rail";
import { CollectionCard } from "@/components/market/collection-card";
import { ItemGrid } from "@/components/market/item-card";
import { Segmented, Toolbar } from "@/components/market/toolbar";
import { SweepTray } from "@/components/market/sweep-tray";
import { applyFilters, defaultFilters, priceExtent, traitFacets } from "@/lib/market/filters";
import { compact, formatEth } from "@/lib/market/format";
import { FilterState, StatusFilter } from "@/lib/market/types";
import { useCatalog } from "@/lib/market/use-catalog";

const PAGE_SIZE = 36;

export function ExploreView({ initialQuery = "" }: { initialQuery?: string }) {
  const { loading, catalog, error } = useCatalog();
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

  const filtered = useMemo(() => applyFilters(items, filters), [items, filters]);
  const extent = useMemo(() => priceExtent(filtered), [filtered]);
  const selected = useMemo(() => filtered.filter((item) => basket.includes(item.id)), [filtered, basket]);

  function toggleBasket(id: string) {
    setBasket((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

      const listedCount = items.filter((item) => item.priceEth !== null).length;
      const chainCount = catalog?.chainItems ?? 0;
      const trending = useMemo(
        () =>
          [...collections]
            .filter((collection) => collection.floorEth !== null)
            .sort((a, b) => (b.volumeEth ?? 0) - (a.volumeEth ?? 0) || (b.listedCount ?? 0) - (a.listedCount ?? 0))
            .slice(0, 6),
        [collections]
      );

  if (loading) {
    return (
      <div className="flex items-center gap-3 border border-line bg-surface px-5 py-4 text-[13px] text-faint">
        <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading the market from Base…
      </div>
    );
  }

  return (
    <div className="market-enter pb-20">
          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: "Listed now", value: compact(listedCount), icon: ListChecks },
              { label: "Lowest ask", value: extent ? formatEth(extent.min) + " ETH" : "—", icon: Tag },
              { label: "Collections", value: compact(collections.length), icon: Layers },
              { label: "On Base", value: compact(chainCount) + " items", icon: Landmark },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="rounded-xl border border-line bg-surface px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] text-faint"><Icon size={14} aria-hidden="true" />{label}</p>
                <p className="num mt-0.5 text-[18px] font-semibold text-paper">{value}</p>
              </div>
            ))}
          </div>

          {trending.length ? (
            <section className="mb-6">
              <div className="mb-2.5 flex items-end justify-between gap-4">
                    <div>
                      <h2 className="flex items-center gap-2 text-[18px] sm:text-[20px]"><Flame size={18} aria-hidden="true" className="text-mute" />Trending collections</h2>
                    </div>
                    <Link href="/rankings" className="link-underline inline-flex items-center gap-1.5 text-[12px] text-mute hover:text-paper"><Trophy size={14} aria-hidden="true" />All rankings</Link>
                  </div>
                  <div className="grid gap-2">
                {trending.map((collection) => (
                  <CollectionCard key={collection.key} collection={collection} />
                ))}
              </div>
            </section>
          ) : null}

          {error ? (
                <p role="alert" className="mb-5 flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[12.5px] text-gold">
          <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{error} Live inventory is unavailable until the Base read succeeds. No sample inventory is substituted.</span>
        </p>
      ) : null}

      <div className="mb-4">
        <Segmented<StatusFilter>
          label="Listing status"
          value={filters.status}
          onChange={(status) => setFilters({ ...filters, status })}
          options={[
            { key: "all", label: "All", count: items.length, icon: LayoutGrid },
            { key: "buy-now", label: "Buy now", count: items.filter((item) => item.priceEth !== null).length, icon: ShoppingBag },
          ]}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[208px_minmax(0,1fr)]">
        <div className={railOpen ? "block" : "hidden lg:block"}>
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
              <h2 className="mt-3 text-[20px]">No active listings on Base yet.</h2>
              <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-mute">PLUCO only shows listings read from the deployed marketplace contract. No sample tokens, prices or seller wallets are substituted.</p>
              <div className="mt-5 flex flex-wrap gap-3"><Link href="/collections" className="btn btn-secondary text-[12px]"><LayoutGrid size={14} aria-hidden="true" />Browse registered collections</Link><Link href="/mint" className="btn text-[12px]"><Sparkles size={14} aria-hidden="true" />Mint a piece</Link></div>
            </EmptyState>
          ) : filtered.length === 0 ? (
                <EmptyState icon={SearchX} className="mt-6 items-start rounded-2xl border border-line bg-surface p-10 text-left">
                  <p className="eyebrow mt-4">Nothing matches</p>
              <h2 className="mt-3 text-[20px]">No items for this combination.</h2>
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
            Only active listings and registered collections read from Base are shown. Historical sales and offers are not fabricated.
            <Link href="/collections" className="link-underline inline-flex shrink-0 items-center gap-1 text-mute"><LayoutGrid size={14} aria-hidden="true" />Collections</Link>
          </p>
        </div>
      </div>

      <SweepTray items={selected} onClear={() => setBasket([])} onRemove={(id) => setBasket((current) => current.filter((value) => value !== id))} />
    </div>
  );
}
