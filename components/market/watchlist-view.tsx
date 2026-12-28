"use client";

import Link from "next/link";
import { Heart, Trash2 } from "lucide-react";
import { useWatchlist } from "@/lib/watchlist";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatUsd, useEthUsd } from "@/lib/eth-price";
import { formatEth } from "@/lib/market/format";
import { ItemCard } from "./item-card";
import { EmptyState } from "@/components/ui/market-icons";

/**
 * Watched items resolved against the real catalog. Ids the catalog scan
 * does not currently contain (unlisted, or beyond the scan cap) are shown
 * honestly as unresolved rows with a direct link — never dropped silently
 * and never given an invented price.
 */
export function WatchlistView() {
  const { ids, toggle } = useWatchlist();
  const { loading, catalog, error } = useCatalog();
  const { rate } = useEthUsd();

  if (ids.length === 0) {
    return (
      <EmptyState icon={Heart} title="Nothing watched yet" className="py-16">
        <p className="mx-auto max-w-[420px] text-[13px] leading-6 text-mute">
          Tap the heart on any item to watch it here. Sales, offers and price
          changes on watched items appear in your alerts. The list is stored
          only in this browser.
        </p>
        <Link href="/explore/" className="focus-ring mt-5 inline-flex h-11 items-center rounded-full bg-paper px-5 text-[13px] font-semibold text-ink">
          Explore items
        </Link>
      </EmptyState>
    );
  }

  const byId = new Map((catalog?.items ?? []).map((item) => [item.id.toLowerCase(), item]));
  const floorByCollection = new Map((catalog?.collections ?? []).map((c) => [c.key.toLowerCase(), c.floorEth]));
  const resolved = ids.map((id) => byId.get(id.toLowerCase())).filter(Boolean);
  const unresolved = ids.filter((id) => !byId.has(id.toLowerCase()));

  return (
    <div>
      <p className="text-[12.5px] leading-6 text-mute" role="status">
        {loading
          ? "Reading watched items from Base…"
          : error && !catalog
            ? "Couldn't read the catalog right now, so prices are unknown — your watched list itself is intact below."
            : `${ids.length} watched · ${resolved.length} in the current catalog scan`}
      </p>

      {resolved.length > 0 ? (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {resolved.map((item) => {
            const floor = floorByCollection.get(item!.collectionKey.toLowerCase());
            const usd = formatUsd(item!.priceEth, rate);
            return (
              <div key={item!.id}>
                <ItemCard item={item!} />
                <p className="num mt-1.5 px-1 text-[11.5px] leading-5 text-faint">
                  {item!.priceEth !== null && floor !== null && floor !== undefined
                    ? item!.priceEth <= floor
                      ? "At collection floor"
                      : `${formatEth(item!.priceEth - floor)} ETH above floor (${formatEth(floor)} ETH)`
                    : "Collection floor unknown"}
                  {usd ? ` · ≈ ${usd}` : ""}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}

      {unresolved.length > 0 && !loading ? (
        <div className="mt-8">
          <h2 className="text-[15px] font-medium">Not in the current catalog scan</h2>
          <p className="mt-1 text-[12px] leading-6 text-faint">
            These are unlisted or beyond the newest-listings scan. Open one to
            see its live state; no price is guessed here.
          </p>
          <ul className="mt-3 divide-y divide-line border border-line">
            {unresolved.map((id) => (
              <li key={id} className="flex items-center gap-3 px-4 py-2">
                <Link href={"/items/" + encodeURIComponent(id) + "/"} className="focus-ring num min-w-0 flex-1 truncate text-[12.5px] text-body hover:text-paper">
                  {id}
                </Link>
                <button
                  type="button"
                  onClick={() => toggle(id)}
                  aria-label={"Remove " + id + " from watchlist"}
                  className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-mute hover:text-paper"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
