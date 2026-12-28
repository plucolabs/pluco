"use client";

import Link from "next/link";
import { Compass, Loader2, RefreshCw, Rss, TriangleAlert } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatEth } from "@/lib/market/format";
import { EthIcon } from "@/components/ui/eth-icon";

export default function AppFeed() {
  const { catalog, loading, error, reload, stale } = useCatalog();
  const items = (catalog?.items ?? []).filter((item) => item.image && item.priceEth !== null).slice(0, 12);

  return (
    <main>
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Feed</p>
      <h1 className="mt-4 text-3xl font-semibold sm:text-4xl">What is new</h1>
      <p className="mt-3 max-w-[520px] text-sm leading-6 text-body">
        The latest active listings in the newest-220 scan per marketplace, read live from Base.
      </p>

      {stale && items.length ? <p role="status" className="mt-4 text-[12px] text-gold">Showing the last read catalog — refresh in progress.</p> : null}
      {loading && !items.length ? (
        <p className="mt-8 flex items-center gap-2 text-[13px] text-body" role="status">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading the latest listings from Base…
        </p>
      ) : error && !items.length ? (
        <div className="mt-8 rounded-2xl border border-line bg-surface p-6">
          <p className="flex items-center gap-2 text-[13px] text-paper" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> The feed could not be read from Base right now.
          </p>
          <button type="button" onClick={reload} className="btn-secondary mt-4"><RefreshCw size={13} aria-hidden="true" /> Try again</button>
        </div>
      ) : items.length ? (
        <ol className="mt-8 max-w-[860px] divide-y divide-line border-y border-line">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                href={"/items/" + encodeURIComponent(item.id) + "/"}
                className="flex items-center gap-3 py-3 transition hover:opacity-90"
              >
                <span className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- artwork is served from user-selected content gateways */}
                  <img src={item.image!} alt={item.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-paper">{item.name}</span>
                  <span className="block truncate text-[12px] text-mute">{item.collectionName}</span>
                </span>
                {item.priceEth !== null ? (
                  <span className="num flex shrink-0 items-center gap-1 text-[12.5px] text-body">
                    <EthIcon size={11} />
                    {formatEth(item.priceEth)}
                  </span>
                ) : (
                  <span className="shrink-0 text-[12px] text-faint">Not listed</span>
                )}
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <div className="mt-8 rounded-2xl border border-dashed border-line-strong p-8 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-line bg-surface">
            <Rss size={18} aria-hidden="true" />
          </span>
          <p className="mt-3 text-[13px] text-body">No listed pieces with artwork in the current scan right now. New listings appear here as they are scanned.</p>
          <Link href="/app/explore" className="btn-secondary mt-4 inline-flex">
            <Compass size={14} aria-hidden="true" /> Explore collections
          </Link>
        </div>
      )}
    </main>
  );
}
