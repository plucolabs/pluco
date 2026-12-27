"use client";

/** Collections directory: search, category filter and sort over live catalog data. */

import { useMemo, useState } from "react";
import Link from "next/link";
import { BadgeCheck, Loader2, Search } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { compact, formatEth } from "@/lib/market/format";
import { EthIcon } from "@/components/ui/eth-icon";
import { ChangeBadge } from "@/components/market/collection-card";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { cn } from "@/lib/cn";

type Sort = "listed" | "floor-asc" | "floor-desc" | "volume" | "name";

const SORTS: { key: Sort; label: string }[] = [
  { key: "listed", label: "Most listed" },
  { key: "volume", label: "Volume" },
  { key: "floor-asc", label: "Floor: low to high" },
  { key: "floor-desc", label: "Floor: high to low" },
  { key: "name", label: "Name" },
];

export function CollectionsView() {
  const { loading, catalog, error } = useCatalog();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<Sort>("listed");

  const collections = useMemo(() => catalog?.collections ?? [], [catalog]);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of collections) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
    return ["All", ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)];
  }, [collections]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = collections.filter(
      (c) =>
        (category === "All" || c.category === category) &&
        (!q || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))
    );
    const floor = (v: number | null, fallback: number) => v ?? fallback;
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case "volume": return (b.volumeEth ?? -1) - (a.volumeEth ?? -1);
        case "floor-asc": return floor(a.floorEth, Infinity) - floor(b.floorEth, Infinity);
        case "floor-desc": return floor(b.floorEth, -Infinity) - floor(a.floorEth, -Infinity);
        case "name": return a.name.localeCompare(b.name);
        default: return b.listedCount - a.listedCount || a.name.localeCompare(b.name);
      }
    });
  }, [collections, query, category, sort]);

  if (loading) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-8 text-[13px] text-faint" role="status">
        <Loader2 size={14} className="animate-spin" /> Reading collections from Base…
      </div>
    );
  }

  return (
    <div className="market-enter">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search collections"
            aria-label="Search collections"
            className="h-11 w-full rounded-full border border-line bg-surface pl-11 pr-4 text-[13.5px] text-paper outline-none placeholder:text-faint focus:border-line-strong"
          />
        </label>
        <label className="flex items-center gap-2 text-[12.5px] text-mute">
          Sort
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort collections"
            className="h-11 rounded-full border border-line bg-surface px-4 text-[13px] text-paper outline-none focus:border-line-strong"
          >
            {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      </div>

      <div className="scrollbar-hide -mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Category">
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={cn(
              "focus-ring shrink-0 rounded-full border px-4 py-2 text-[12.5px] font-medium transition",
              category === c
                ? "border-paper bg-paper text-ink"
                : "border-line bg-surface text-body hover:border-line-strong hover:text-paper"
            )}
          >
            {c}
          </button>
        ))}
      </div>

      <p className="num mt-4 text-[12px] text-faint" role="status">
        {rows.length} of {collections.length} collections
      </p>

      {error && !collections.length ? (
        <p role="alert" className="mt-4 rounded-2xl border border-line bg-surface px-5 py-6 text-[13px] leading-6 text-mute">
          {error} Collections are unavailable until the Base read succeeds.
        </p>
      ) : !rows.length ? (
        <div className="mt-4 rounded-2xl border border-dashed border-line-strong p-10 text-center">
          <h2 className="text-[20px]">{collections.length ? "No collections match." : "No collections registered yet."}</h2>
          <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-6 text-mute">
            {collections.length
              ? "Try a different search or category."
              : "The first collection registered on Base appears here automatically."}
          </p>
          <Link href="/mint" className="btn btn-light mt-5 h-10 px-5 text-[13px]">Create a collection</Link>
        </div>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((row) => {
            const cover = (catalog?.items ?? []).find((i) => i.collectionKey === row.key && i.image)?.image ?? null;
            const href = row.address ? "/collections/" + row.address + "/" : "/explore/?q=" + encodeURIComponent(row.name);
            return (
              <Link key={row.key} href={href} className="lift group overflow-hidden rounded-2xl border border-line bg-surface focus-ring">
                <div className="aspect-[16/9] overflow-hidden bg-surface-2">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" />
                  ) : (
                    <ArtworkUnavailable label={row.name} />
                  )}
                </div>
                <div className="p-4">
                  <p className="flex items-center gap-1.5 text-[15px] font-semibold text-paper">
                    <span className="truncate">{row.name}</span>
                    <BadgeCheck size={14} className="shrink-0 text-mute" aria-label="Registered" />
                  </p>
                  <p className="mt-0.5 text-[12px] text-faint">{row.category}</p>
                  <dl className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-3 text-center">
                    <div>
                      <dt className="text-[10px] uppercase tracking-[.1em] text-faint">Floor</dt>
                      <dd className="num mt-1 flex items-center justify-center gap-1 text-[12.5px] font-semibold text-paper">
                        {row.floorEth === null ? "—" : <><EthIcon size={8} />{formatEth(row.floorEth)}</>}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-[.1em] text-faint">7d</dt>
                      <dd className="mt-1"><ChangeBadge value={row.floorChange7d} /></dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-[.1em] text-faint">Volume</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{row.volumeEth == null ? "—" : formatEth(row.volumeEth)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-[.1em] text-faint">Listed</dt>
                      <dd className="num mt-1 text-[12.5px] font-semibold text-paper">{compact(row.listedCount)}</dd>
                    </div>
                  </dl>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
