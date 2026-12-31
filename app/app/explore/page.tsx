"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, Search, SearchX, TriangleAlert, X } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatEth } from "@/lib/market/format";
import { EthIcon } from "@/components/ui/eth-icon";
import { TokenMarketList } from "@/components/market/token-market-list";

export default function AppExplore() {
  const { catalog, loading, error, reload, stale } = useCatalog();
  const [visibleCount, setVisibleCount] = useState(36);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // The bottom-nav Search action lands here as /app/explore/#search; focus
  // the field on arrival (and if the hash is set while already here).
  useEffect(() => {
    function focusSearch() {
      if (window.location.hash !== "#search") return;
      searchRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      searchRef.current?.focus({ preventScroll: true });
    }
    focusSearch();
    window.addEventListener("hashchange", focusSearch);
    return () => window.removeEventListener("hashchange", focusSearch);
  }, []);

  const rows = useMemo(() => {
    const all = (catalog?.items ?? []).filter((item) => item.image && item.priceEth !== null);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((item) =>
      item.name.toLowerCase().includes(q) ||
      item.collectionName.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      String(item.tokenId) === q.replace(/^#/, ""));
  }, [catalog, query]);

  return (
    <main>
      <h1 className="text-[22px] font-semibold sm:text-[26px]">Explore</h1>

      <div className="mt-5 flex h-11 max-w-[420px] items-center gap-2 rounded-full border border-line px-3 py-1">
        <Search size={15} className="shrink-0 text-mute" aria-hidden="true" />
        <input
          id="app-explore-search"
          ref={searchRef}
          data-bare
          value={query}
          onChange={(event) => { setQuery(event.target.value); setVisibleCount(36); }}
          placeholder="Search artwork, collections, categories"
          aria-label="Search artwork, collections and categories"
          className="w-full bg-transparent text-[13px] text-paper outline-none placeholder:text-mute"
        />
        {query ? (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="touch-target grid h-8 w-8 shrink-0 place-items-center rounded-full text-mute hover:text-paper">
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {stale && rows.length ? <p role="status" className="mt-4 text-[12px] text-gold">Showing the last read catalog — refresh in progress.</p> : null}
      {rows.length ? (
        <ol className="mt-5 mx-auto max-w-[860px] divide-y divide-line border-y border-line">
          {rows.slice(0, visibleCount).map((item, index) => {
            return (
              <li key={item.id}>
                <Link
                  href={"/items/" + encodeURIComponent(item.id) + "/"}
                  className="flex items-center gap-3 py-2.5 transition hover:opacity-90"
                >
                  <span className="num w-6 shrink-0 text-right text-[12px] text-faint">{index + 1}</span>
                  <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-surface-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- artwork is served from user-selected content gateways */}
                    <img src={item.image!} alt={item.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-paper">{item.name}</span>
                    <span className="block truncate text-[11.5px] text-mute">{item.collectionName}</span>
                  </span>
                  {item.priceEth !== null ? (
                    <span className="num flex w-16 shrink-0 items-center justify-end gap-1 text-[12.5px] text-body">
                      <EthIcon size={11} /><span className="sr-only">ETH</span>
                      {formatEth(item.priceEth)}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ol>
      ) : null}
      {rows.length > visibleCount ? <button type="button" onClick={() => setVisibleCount((v) => v + 36)} className="btn-secondary mt-5 text-[12px]">Show {Math.min(36, rows.length - visibleCount)} more of {rows.length}</button> : null}
      {rows.length ? null : loading ? (
        <p className="mt-6 flex items-center gap-2 text-[13px] text-body" role="status">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Reading artwork…
        </p>
      ) : error ? (
        <div className="mt-6">
          <p className="flex items-center gap-2 text-[13px] text-body" role="alert">
            <TriangleAlert size={13} aria-hidden="true" /> Artwork could not be read right now.
          </p>
          <button type="button" onClick={reload} className="btn-secondary mt-3"><RefreshCw size={13} aria-hidden="true" /> Try again</button>
        </div>
      ) : (
        <p className="mt-6 flex items-center gap-2 text-[13px] text-body">
          <SearchX size={14} aria-hidden="true" />
          {query.trim() ? <>Nothing matches “{query.trim()}”. <button type="button" onClick={() => setQuery("")} className="inline-flex min-h-11 items-center underline underline-offset-4">Clear search</button></> : "No listed artwork right now."}
        </p>
      )}

      <div className="mt-12">
        <TokenMarketList />
      </div>
    </main>
  );
}
