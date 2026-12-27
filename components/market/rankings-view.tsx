"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown, Hash, Layers, Loader2, Shapes, Trophy, type LucideIcon } from "lucide-react";
import { CategoryIcon, EmptyState, STAT_ICONS, VerifiedBadge } from "@/components/ui/market-icons";
import { ChangeBadge } from "@/components/market/collection-card";
import { useCatalog } from "@/lib/market/use-catalog";
import { compact, formatEth } from "@/lib/market/format";
import { CollectionSummary } from "@/lib/market/types";
import { cn } from "@/lib/cn";
import { EthIcon } from "@/components/ui/eth-icon";
import { useActivityStats, statsFor } from "@/lib/market/use-activity-stats";
import { listedPercent } from "@/lib/market/collection-stats";

type SortField = "floor" | "change" | "volume" | "sales" | "topOffer" | "listed" | "items" | "owners" | "name";

function numeric(row: CollectionSummary, field: SortField): number {
  switch (field) {
    case "floor":
      return row.floorEth ?? Number.NEGATIVE_INFINITY;
    case "change":
      return row.floorChange7d ?? Number.NEGATIVE_INFINITY;
    case "volume":
      return row.volumeEth ?? Number.NEGATIVE_INFINITY;
    case "topOffer":
      return row.topOfferEth ?? Number.NEGATIVE_INFINITY;
    case "listed":
      return row.listedCount;
    case "items":
      return row.itemCount ?? 0;
    case "owners":
      return row.ownerCount ?? Number.NEGATIVE_INFINITY;
    default:
      return 0;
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
  const { loading, catalog } = useCatalog();
  const activityStats = useActivityStats();
  const [field, setField] = useState<SortField>("floor");
  const [descending, setDescending] = useState(true);

  const rows = useMemo(() => {
    const list = [...(catalog?.collections ?? [])];
    const value = (row: CollectionSummary) => {
      if (field === "volume") return statsFor(activityStats, row.key)?.volumeEth ?? numeric(row, field);
      if (field === "sales") return statsFor(activityStats, row.key)?.sales ?? Number.NEGATIVE_INFINITY;
      return numeric(row, field);
    };
    list.sort((a, b) => {
      if (field === "name") return a.name.localeCompare(b.name) * (descending ? -1 : 1);
      const diff = value(a) - value(b);
      return (diff === 0 ? a.name.localeCompare(b.name) : diff) * (descending ? -1 : 1);
    });
    return list;
  }, [catalog, field, descending, activityStats]);

  if (loading) {
    return <div className="flex items-center gap-3 text-[13px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" /> Ranking collections…</div>;
  }

  if (!rows.length) return (
    <EmptyState icon={Trophy} className="rounded-2xl border border-line bg-surface px-5 py-8">
      <p className="mt-3 max-w-[480px] text-sm leading-6 text-mute">No registered collections are available from the Base registry yet. Rankings will appear when real collection and listing data exists.</p>
    </EmptyState>
  );

  const headers: { key: SortField; label: string; numeric?: boolean; icon: LucideIcon }[] = [
    { key: "name", label: "Collection", icon: Layers },
    { key: "floor", label: "Floor", numeric: true, icon: STAT_ICONS.floor },
    { key: "change", label: "7d change", numeric: true, icon: STAT_ICONS.change },
    { key: "volume", label: "Recent volume", numeric: true, icon: STAT_ICONS.volume },
    { key: "sales", label: "Sales", numeric: true, icon: STAT_ICONS.sales },
    { key: "topOffer", label: "Top offer", numeric: true, icon: STAT_ICONS.bestOffer },
    { key: "listed", label: "Listed", numeric: true, icon: STAT_ICONS.listed },
    { key: "items", label: "Items", numeric: true, icon: STAT_ICONS.items },
    { key: "owners", label: "Owners", numeric: true, icon: STAT_ICONS.owners },
  ];

  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[980px] border-collapse text-left">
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
                <button
                  type="button"
                  aria-label={`Sort by ${header.label}${field === header.key ? (descending ? ", currently descending" : ", currently ascending") : ""}`}
                  onClick={() => { if (field === header.key) setDescending(!descending); else { setField(header.key); setDescending(true); } }}
                  className={cn("focus-ring inline-flex items-center gap-1 transition hover:text-paper", field === header.key && "text-paper")}
                >
                  <header.icon size={14} aria-hidden="true" />
                  {header.label}
                  {field === header.key
                    ? (descending ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowUp size={14} aria-hidden="true" />)
                    : <ChevronsUpDown size={14} aria-hidden="true" className="opacity-50" />}
                </button>
              </th>
            ))}
            <th scope="col" className="px-5 py-3.5 font-medium"><span className="inline-flex items-center gap-1"><Shapes size={14} aria-hidden="true" />Category</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const change = row.floorChange7d;
            return (
              <tr key={row.key} className="border-b border-line/60 transition last:border-0 hover:bg-paper/[.03]">
                <td className="num px-5 py-3 text-[12px] text-faint">{index + 1}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    {(() => { const cover = (catalog?.items ?? []).find((i) => i.collectionKey === row.key && i.image)?.image; return cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cover} alt="" loading="lazy" decoding="async" className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover" />
                    ) : (
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] font-semibold text-white" style={{ backgroundImage: avatarFor(row.key) }}>
                        {row.name.slice(0, 1).toUpperCase()}
                      </span>
                    ); })()}
                    <span className="flex min-w-0 items-center gap-1.5">
                      {row.address ? (
                        <Link href={"/collections/" + row.address + "/"} className="truncate text-[13px] font-semibold text-paper hover:text-accent-2">{row.name}</Link>
                      ) : (
                        <Link href={"/collections/" + row.key} className="truncate text-[13px] font-semibold text-paper hover:text-accent-2">{row.name}</Link>
                      )}
                      <VerifiedBadge size={14} className="text-mute" />
                    </span>
                  </div>
                </td>
                <td className="num px-4 py-3 text-right text-[12.5px] font-medium text-paper">
                  {row.floorEth === null ? <span className="text-faint">—</span> : (
                    <span className="inline-flex items-center gap-1.5"><EthIcon size={9} className="text-accent-2" />{formatEth(row.floorEth)}</span>
                  )}
                </td>
                <td className="num px-4 py-3 text-right text-[12.5px] font-medium">
                  <ChangeBadge value={change} />
                </td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{(() => { const volume = statsFor(activityStats, row.key)?.volumeEth ?? row.volumeEth; return volume == null ? "—" : formatEth(volume); })()}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{statsFor(activityStats, row.key) === null ? "—" : compact(statsFor(activityStats, row.key)!.sales)}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{row.topOfferEth == null ? "—" : formatEth(row.topOfferEth)}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{compact(row.listedCount)}{listedPercent(row.listedCount, row.itemCount) !== null ? <span className="text-faint"> · {listedPercent(row.listedCount, row.itemCount)!.toFixed(0)}%</span> : null}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{row.itemCount === null ? "—" : compact(row.itemCount)}</td>
                <td className="num px-4 py-3 text-right text-[12.5px] text-body">{row.ownerCount == null ? "—" : compact(row.ownerCount)}</td>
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
  );
}
