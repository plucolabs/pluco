"use client";

import Link from "next/link";
import { Heart, Trash2 } from "lucide-react";
import { collectionAddressFromWatchId, useWatchlist } from "@/lib/watchlist";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatUsd, useEthUsd } from "@/lib/eth-price";
import { formatEth, shortAddress } from "@/lib/market/format";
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
          Tap the heart on any item or collection to watch it here. Sales,
          offers, price changes and floor drops appear in your alerts while
          PLUCO is open. The list is stored only in this browser.
        </p>
        <Link href="/explore/" className="focus-ring mt-5 inline-flex h-11 items-center rounded-full bg-paper px-5 text-[13px] font-semibold text-ink">
          Explore items
        </Link>
      </EmptyState>
    );
  }

  const byId = new Map((catalog?.items ?? []).map((item) => [item.id.toLowerCase(), item]));
  const floorByCollection = new Map((catalog?.collections ?? []).map((c) => [c.key.toLowerCase(), c.floorEth]));
  const collectionIds = ids.filter((id) => collectionAddressFromWatchId(id) !== null);
  const itemIds = ids.filter((id) => collectionAddressFromWatchId(id) === null);
  const resolved = itemIds.map((id) => byId.get(id.toLowerCase())).filter(Boolean);
  const unresolved = itemIds.filter((id) => !byId.has(id.toLowerCase()));

  return (
    <div>
      <p className="text-[12.5px] leading-6 text-mute" role="status">
        {loading
          ? "Reading watched items from Base…"
          : error && !catalog
            ? "Couldn't read the catalog right now, so prices are unknown — your watched list itself is intact below."
            : error && catalog
              ? "Catalog refresh failed — showing the last read catalog; prices may be stale."
              : `${ids.length} watched (${collectionIds.length} collections, ${itemIds.length} items) · ${resolved.length} items in the current catalog scan`}
      </p>

      {collectionIds.length > 0 ? (
        <div className="mt-6">
          <h2 className="text-[15px] font-medium">Watched collections</h2>
          <p className="mt-1 text-[12px] leading-6 text-faint">
            New listings, price changes, sales and floor drops in these collections
            appear in your alerts while PLUCO is open.
          </p>
          <ul className="mt-3 divide-y divide-line border border-line">
            {collectionIds.map((id) => {
              const address = collectionAddressFromWatchId(id)!;
              const summary = (catalog?.collections ?? []).find((c) => c.key.toLowerCase() === address);
              const floor = floorByCollection.get(address);
              return (
                <li key={id} className="flex items-center gap-3 px-4 py-2">
                  <Link href={"/collections/" + address + "/"} className="focus-ring min-w-0 flex-1 py-2">
                    <span className="block truncate text-[13.5px] font-medium text-paper">{summary?.name ?? address}</span>
                    <span className="num mt-0.5 block text-[11.5px] text-faint">
                      {loading && !catalog
                        ? "Reading floor from Base…"
                        : floor !== null && floor !== undefined
                          ? `Floor ${formatEth(floor)} ETH · ${summary?.listedCount ?? 0} listed in scan`
                          : "No listed floor in the current catalog scan"}
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggle(id)}
                    aria-label={"Stop watching " + (summary?.name ?? address)}
                    className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-mute hover:text-paper"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {resolved.length > 0 ? (
        <div className="market-grid mt-6">
          {resolved.map((item) => {
            const floor = floorByCollection.get(item!.collectionKey.toLowerCase());
            const usd = formatUsd(item!.priceEth, rate);
            return (
              <div key={item!.id}>
                <ItemCard item={item!} />
                <p className="num mt-1.5 min-h-[20px] px-1 text-[11.5px] leading-5 text-faint">
                  {item!.priceEth !== null && floor !== null && floor !== undefined
                    ? item!.priceEth < floor
                      ? "Below the scanned collection floor"
                      : item!.priceEth === floor
                        ? "At collection floor"
                      : `${formatEth(item!.priceEth - floor)} ETH above floor (${formatEth(floor)} ETH)`
                    : "Collection floor unknown"}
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
                <Link href={"/items/" + encodeURIComponent(id) + "/"} className="focus-ring num flex min-h-11 min-w-0 flex-1 items-center truncate text-[12.5px] text-body hover:text-paper">
                  {id.includes(":") ? shortAddress(id.split(":")[0]) + " · #" + id.split(":").slice(1).join(":") : id}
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
