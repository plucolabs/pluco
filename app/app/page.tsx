"use client";

import Link from "next/link";
import { ArrowRight, Compass, Images, Loader2, RefreshCw, TriangleAlert, Users, Wallet } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatEth } from "@/lib/market/format";
import { EthIcon } from "@/components/ui/eth-icon";

export default function AppHome() {
  const { catalog, loading, error, reload, stale } = useCatalog();
  const items = (catalog?.items ?? []).filter((item) => item.image && item.priceEth !== null).slice(0, 6);

  return (
    <main>
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Home</p>
      <h1 className="mt-4 text-[22px] font-semibold sm:text-[26px]">Welcome to PLUCO</h1>

      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/app/explore" className="glass flex min-h-11 items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-medium text-paper">
          <Compass size={16} strokeWidth={1.6} aria-hidden="true" /> Explore
        </Link>
        <Link href="/app/feed" className="glass flex min-h-11 items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-medium text-paper">
          <Users size={16} strokeWidth={1.6} aria-hidden="true" /> Feed
        </Link>
        <Link href="/app/wallet" className="glass flex min-h-11 items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-medium text-paper">
          <Wallet size={16} strokeWidth={1.6} aria-hidden="true" /> Portfolio
        </Link>
      </div>

      {stale && items.length ? <p role="status" className="mt-4 text-[12px] text-gold">Showing the last read catalog — refresh in progress.</p> : null}
      <section className="mt-10">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-[16px] font-semibold">New to collect</h2>
          <Link href="/app/explore" className="inline-flex min-h-11 items-center gap-1 text-[12px] text-mute transition hover:text-paper">View all <ArrowRight size={12} aria-hidden="true" /></Link>
        </div>

        {items.length ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((item) => (
              <Link
                key={item.id}
                href={"/items/" + encodeURIComponent(item.id) + "/"}
                className="glass overflow-hidden rounded-2xl p-2 text-left transition hover:-translate-y-0.5"
              >
                <div className="aspect-square overflow-hidden rounded-xl bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- artwork is served from user-selected content gateways */}
                  <img src={item.image!} alt={item.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                </div>
                <div className="flex items-center justify-between gap-2 px-1 pb-1 pt-2.5">
                  <p className="truncate text-[12.5px] font-medium text-paper">{item.name}</p>
                  {item.priceEth !== null ? (
                    <span className="flex shrink-0 items-center gap-1 text-[12px] text-body">
                      <EthIcon size={11} /><span className="sr-only">ETH</span>
                      {formatEth(item.priceEth)}
                    </span>
                  ) : null}
                </div>
              </Link>
            ))}
          </div>
        ) : loading ? (
          <p className="mt-4 flex items-center gap-2 text-[13px] text-body" role="status">
            <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Reading listings…
          </p>
        ) : error ? (
          <div className="mt-4">
            <p className="flex items-center gap-2 text-[13px] text-body" role="alert">
              <TriangleAlert size={13} aria-hidden="true" /> Listings could not be read right now.
            </p>
            <button type="button" onClick={reload} className="btn-secondary mt-3"><RefreshCw size={13} aria-hidden="true" /> Try again</button>
          </div>
        ) : (
          <p className="mt-4 flex items-center gap-2 text-[13px] text-body">
            <Images size={14} aria-hidden="true" /> No listed pieces with artwork right now. Check back soon.
          </p>
        )}
      </section>
    </main>
  );
}
