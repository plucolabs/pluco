"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown, Hash, Layers, Loader2, Shapes, Trophy, type LucideIcon } from "lucide-react";
import { CategoryIcon, EmptyState, STAT_ICONS } from "@/components/ui/market-icons";
import { useCatalog } from "@/lib/market/use-catalog";
import { compact, formatEth, listedPercentLabel } from "@/lib/market/format";
import { CollectionSummary } from "@/lib/market/types";
import { cn } from "@/lib/cn";
import { EthIcon } from "@/components/ui/eth-icon";
import { useActivityStats, statsFor } from "@/lib/market/use-activity-stats";
import { useLifetimeIndex } from "@/lib/market/indexer";
import { ACTIVITY_STATS_NOTE, CATALOG_SCAN_NOTE, listedPercent } from "@/lib/market/collection-stats";
import { excludeWashSales, WASH_EXCLUSION_NOTE } from "@/lib/market/display-core";
import { duplicateNameKeys, isRegisteredCollection } from "@/lib/search-core";
import { shortAddress } from "@/lib/market/format";
import { TriangleAlert } from "lucide-react";
import { scanCountLabel } from "@/lib/market/structure-core";

type SortField = "floor" | "volume" | "sales" | "listed" | "items" | "owners" | "name";

/** Sort value, or null when unknown — unknowns rank last in both directions. */
function numeric(row: CollectionSummary, field: SortField): number | null {
  switch (field) {
    case "floor":
      return row.floorEth;
    case "volume":
      return row.volumeEth ?? null;
    case "listed":
      return row.listedCount;
    case "items":
      return row.itemCount;
    case "owners":
      return row.ownerCount;
    default:
      return null;
  }
}

const AVATARS = [
  "linear-gradient(135deg,#111111,#555555)",
  "linear-gradient(135deg,#222222,#666666)",
  "linear-gradient(135deg,#444444,#888888)",
  "linear-gradient(135deg,#666666,#aaaaaa)",
];

function avatarFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
}

export function RankingsView() {
  const { loading, catalog, error, reload } = useCatalog();
  const activityStats = useActivityStats();
  const lifetime = useLifetimeIndex();
  // Wash-excluded lifetime stats recomputed from indexed events, so
  // self-sales never buy a ranking once the lifetime scan completes.
  const lifetimeByCollection = useMemo(() => {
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
  const lifetimeFor = useCallback((key: string) => lifetime.complete ? lifetimeByCollection.get(key.toLowerCase()) ?? null : null, [lifetime.complete, lifetimeByCollection]);
  const duplicates = useMemo(() => duplicateNameKeys(catalog?.collections ?? []), [catalog]);
  // Default: recent-window volume, not floor — a high floor alone is not activity.
  const [field, setField] = useState<SortField>("volume");
  const [descending, setDescending] = useState(true);

  const rows = useMemo(() => {
    const list = [...(catalog?.collections ?? [])];
    const value = (row: CollectionSummary): number | null => {
      if (field === "volume") return lifetimeFor(row.key)?.volumeEth ?? statsFor(activityStats, row.key)?.volumeEth ?? numeric(row, field);
      if (field === "sales") return lifetimeFor(row.key)?.sales ?? statsFor(activityStats, row.key)?.sales ?? null;
      return numeric(row, field);
    };
    list.sort((a, b) => {
      if (field === "name") return a.name.localeCompare(b.name) * (descending ? -1 : 1);
      const va = value(a);
      const vb = value(b);
      // Unknowns last whichever direction is chosen.
      if (va === null && vb === null) return a.name.localeCompare(b.name);
      if (va === null) return 1;
      if (vb === null) return -1;
      const diff = va - vb;
      return (diff === 0 ? a.name.localeCompare(b.name) : diff) * (descending ? -1 : 1);
    });
    return list;
  }, [catalog, field, descending, activityStats, lifetimeFor]);

  // Tie-aware ranks: equal sort values share a rank (1, 2, 2, 4).
  const ranks = useMemo(() => {
    const value = (row: CollectionSummary): number | null => {
      if (field === "volume") return lifetimeFor(row.key)?.volumeEth ?? statsFor(activityStats, row.key)?.volumeEth ?? numeric(row, field);
      if (field === "sales") return lifetimeFor(row.key)?.sales ?? statsFor(activityStats, row.key)?.sales ?? null;
      return numeric(row, field);
    };
    return rows.map((row, index) => {
      if (field === "name" || index === 0) return index + 1;
      return value(row) === value(rows[index - 1]) ? -1 : index + 1;
    }).reduce<number[]>((acc, rank, index) => {
      acc.push(rank === -1 ? acc[index - 1] : rank);
      return acc;
    }, []);
  }, [rows, field, activityStats, lifetimeFor]);

  if (loading) {
    return <div className="flex items-center gap-3 text-[13px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" /> Ranking collections…</div>;
  }

  if (!rows.length) return (
    <EmptyState icon={Trophy} className="rounded-2xl border border-line bg-surface px-5 py-8">
      <p className="mt-3 max-w-[480px] text-sm leading-6 text-mute">{error ? "Rankings could not be read right now, so whether collections exist is unknown — this is not an empty registry. " + error : "No registered collections are available from the Base registry yet. Rankings will appear when real collection and listing data exists."}</p>
      {error ? <button type="button" onClick={reload} className="btn-secondary mt-4 px-3 text-[12px]">Retry</button> : null}
    </EmptyState>
  );

  const headers: { key: SortField; label: string; numeric?: boolean; icon: LucideIcon; sortable?: boolean }[] = [
    { key: "name", label: "Collection", icon: Layers },
    { key: "floor", label: "Floor", numeric: true, icon: STAT_ICONS.floor },
    { key: "volume", label: lifetime.complete ? "Volume (lifetime)" : "Volume (window)", numeric: true, icon: STAT_ICONS.volume },
    { key: "sales", label: lifetime.complete ? "Sales (lifetime)" : "Sales (window)", numeric: true, icon: STAT_ICONS.sales },
    { key: "listed", label: "Listed", numeric: true, icon: STAT_ICONS.listed },
    { key: "items", label: "Items", numeric: true, icon: STAT_ICONS.items },
  ];

  return (
    <div>
      <p className="mb-3 text-[11px] leading-5 text-faint">
        {lifetime.complete ? "Ranked by lifetime sale volume; equal values share a rank and unknowns sort last. " + WASH_EXCLUSION_NOTE : "Ranked by sale volume over the last ~66 minutes, which may include self-sales; equal values share a rank and unknowns sort last."} {ACTIVITY_STATS_NOTE} {CATALOG_SCAN_NOTE}
      </p>
      {error ? (
        <p role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-[12.5px] text-mute">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={reload} className="btn-secondary px-3 text-[12px]">Retry</button>
        </p>
      ) : null}
    <div tabIndex={0} role="region" aria-label="Collection rankings" className="overflow-x-auto rounded-2xl border border-line bg-surface [mask-image:linear-gradient(90deg,#000_96%,transparent)] lg:[mask-image:none]">
      <table className="w-full min-w-[860px] border-collapse text-left">
        <thead>
          <tr className="border-b border-line text-[11px] text-faint">
            <th scope="col" className="px-5 py-3.5 font-medium"><span className="inline-flex items-center gap-1"><Hash size={14} aria-hidden="true" /><span className="sr-only">Rank</span></span></th>
            {headers.map((header) => (
              <th
                key={header.key}
                scope="col"
                aria-sort={field === header.key ? (descending ? "descending" : "ascending") : undefined}
                className={cn("px-4 py-3.5 font-medium", header.numeric && "text-right")}
              >
                {header.sortable === false ? (
                  <span className="inline-flex items-center gap-1" title="Owner counts are not reported, so this column cannot be sorted">
                    <header.icon size={14} aria-hidden="true" />
                    {header.label}
                  </span>
                ) : (
                <button
                  type="button"
                  aria-label={`Sort by ${header.label}${field === header.key ? (descending ? ", currently descending" : ", currently ascending") : ""}`}
                  onClick={() => { if (field === header.key) setDescending(!descending); else { setField(header.key); setDescending(header.key !== "name"); } }}
                  className={cn("focus-ring inline-flex min-h-11 items-center gap-1 transition hover:text-paper", field === header.key && "text-paper")}
                >
                  <header.icon size={14} aria-hidden="true" />
                  {header.label}
                  {field === header.key
                    ? (descending ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowUp size={14} aria-hidden="true" />)
                    : <ChevronsUpDown size={14} aria-hidden="true" className="opacity-50" />}
                </button>
                )}
              </th>
            ))}
            <th scope="col" className="px-5 py-3.5 font-medium"><span className="inline-flex items-center gap-1"><Shapes size={14} aria-hidden="true" />Category</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            return (
              <tr key={row.key} className="border-b border-line/60 transition last:border-0 hover:bg-paper/[.03]">
                <td className="num sticky left-0 z-10 bg-ink px-5 py-3 text-[12px] text-faint">{field !== "name" && (field === "volume" ? (lifetimeFor(row.key)?.volumeEth ?? statsFor(activityStats, row.key)?.volumeEth ?? row.volumeEth) : field === "sales" ? (lifetimeFor(row.key)?.sales ?? statsFor(activityStats, row.key)?.sales) : numeric(row, field)) == null ? "—" : ranks[index]}</td>
                <td className="sticky left-[52px] z-10 max-w-[200px] bg-ink px-4 py-3">
                  <div className="flex items-center gap-3">
                    {(() => { const cover = (catalog?.items ?? []).find((i) => i.collectionKey === row.key && i.image)?.image; return cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cover} alt="" loading="lazy" decoding="async" className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover" />
                    ) : (
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] font-semibold text-white" style={{ backgroundImage: avatarFor(row.key) }}>
                        {row.name.slice(0, 1).toUpperCase()}
                      </span>
                    ); })()}
                    <span className="flex min-w-0 flex-col gap-0.5"><span className="flex min-w-0 items-center gap-1.5">
                      {row.address ? (
                        <Link href={"/collections/" + row.address + "/"} title={row.name} className="touch-target inline-flex max-w-full items-center py-2 text-[13px] font-semibold text-paper hover:text-accent-2">{row.name}</Link>
                      ) : (
                        <Link href={"/collections/" + row.key} title={row.name} className="touch-target inline-flex max-w-full items-center py-2 text-[13px] font-semibold text-paper hover:text-accent-2">{row.name}</Link>
                      )}
                      {duplicates.has(row.key.toLowerCase()) ? <span className="inline-flex shrink-0 items-center gap-1 border border-line-strong px-1 py-0.5 text-[9px] uppercase tracking-[.08em] text-gold"><TriangleAlert size={10} aria-hidden="true" />Duplicate</span> : null}
                    </span>
                    <span className="num block truncate font-mono text-[10.5px] text-faint">{row.address ? shortAddress(row.address) : ""}{isRegisteredCollection(row) ? " · Registered" + (row.artist ? " by " + shortAddress(row.artist) : "") : " · Unregistered"}</span></span>
                  </div>
                </td>
                <td className="num px-4 py-3 text-right text-[12.5px] font-medium text-paper">
                  {row.floorEth === null ? <span className="text-faint">—</span> : (
                    <span className="inline-flex items-center gap-1.5"><EthIcon size={11} className="text-accent-2" />{formatEth(row.floorEth)} ETH</span>
                  )}
                </td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{(() => { const volume = lifetimeFor(row.key)?.volumeEth ?? statsFor(activityStats, row.key)?.volumeEth ?? row.volumeEth; return volume == null ? "—" : formatEth(volume) + " ETH"; })()}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{(lifetimeFor(row.key)?.sales ?? statsFor(activityStats, row.key)?.sales) == null ? "—" : compact(lifetimeFor(row.key)?.sales ?? statsFor(activityStats, row.key)!.sales)}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{scanCountLabel(row.listedCount, catalog?.listingsScanBoundHit)}{listedPercent(row.listedCount, row.itemCount) !== null ? <span className="text-faint"> · {listedPercentLabel(listedPercent(row.listedCount, row.itemCount))}</span> : null}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{row.itemCount === null ? "—" : compact(row.itemCount)}</td>
                <td className="px-5 py-3 text-[12px] text-mute">
                  <span className="inline-flex items-center gap-1.5">
                    <CategoryIcon category={row.category} size={14} className="shrink-0 text-faint" />
                    {row.category}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
  );
}
