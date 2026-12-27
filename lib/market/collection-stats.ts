/**
 * Collection statistics derived only from real marketplace data.
 *
 * Sale volume and counts come from indexed onchain activity events (the
 * recent window readMarketActivity returns), never from estimates. Anything
 * the chain does not report stays null and renders as a dash.
 */

import type { ActivityEvent, MarketItem } from "./types";

/** Active listings scanned per marketplace when building the catalog. */
export const CATALOG_SCAN_CAP_PER_MARKETPLACE = 220;

/** Disclosure for any count/floor derived from the capped catalog scan. */
export const CATALOG_SCAN_NOTE =
  "Counts and floors cover the newest 220 active listings scanned per marketplace; older active listings beyond that scan are not included.";

/** Blocks read per activity window (Base mints a block about every 2 seconds). */
export const ACTIVITY_WINDOW_BLOCKS = 2000;

/** Honest label for the activity window: 2,000 blocks x ~2s is about 66 minutes. */
export const ACTIVITY_WINDOW_LABEL = "last ~66 minutes of blocks (2,000 blocks)";

/** Disclosure for sales/volume derived from the activity window. */
export const ACTIVITY_STATS_NOTE =
  "Sales and volume cover only the " + ACTIVITY_WINDOW_LABEL + ". \u2014 means no sale was read for that collection in the window, not a lifetime total.";

export type CollectionActivityStats = {
  /** Completed sales in the indexed activity window. */
  sales: number;
  /** Sum of sale prices in the indexed activity window, ETH. */
  volumeEth: number;
  /** Most recent sale price in the window, ETH. Null without a sale. */
  lastSaleEth: number | null;
  /** Unix seconds of the most recent sale. Null without a sale. */
  lastSaleAt: number | null;
};

export const EMPTY_ACTIVITY_STATS: CollectionActivityStats = {
  sales: 0,
  volumeEth: 0,
  lastSaleEth: null,
  lastSaleAt: null,
};

/** Collection key ("0x…") embedded in an activity item id ("0x…:tokenId"). */
export function collectionKeyOf(itemId: string): string {
  const separator = itemId.lastIndexOf(":");
  return (separator > 0 ? itemId.slice(0, separator) : itemId).toLowerCase();
}

/** Per-collection sale stats from activity events, keyed by collection address. */
export function activityStatsByCollection(
  events: ActivityEvent[]
): Map<string, CollectionActivityStats> {
  const stats = new Map<string, CollectionActivityStats>();
  for (const event of events) {
    if (event.kind !== "sale") continue;
    const key = collectionKeyOf(event.itemId);
    const row = stats.get(key) ?? { ...EMPTY_ACTIVITY_STATS };
    row.sales += 1;
    if (event.priceEth !== null && Number.isFinite(event.priceEth)) {
      row.volumeEth += event.priceEth;
      if (row.lastSaleAt === null || (event.at ?? 0) >= row.lastSaleAt) {
        row.lastSaleEth = event.priceEth;
        row.lastSaleAt = event.at;
      }
    }
    stats.set(key, row);
  }
  return stats;
}

/** Share of minted items currently listed, 0–100. Null when supply is unknown. */
export function listedPercent(listedCount: number, itemCount: number | null | undefined): number | null {
  if (itemCount === null || itemCount === undefined || itemCount <= 0) return null;
  return Math.min(100, (listedCount / itemCount) * 100);
}

/** Distinct sellers among listed items — a real lower bound on holder spread. */
export function distinctSellers(items: MarketItem[]): number {
  const sellers = new Set<string>();
  for (const item of items) {
    if (item.priceEth !== null && item.seller) sellers.add(item.seller.toLowerCase());
  }
  return sellers.size;
}

/** Trait facets for one collection's items: type -> sorted values with counts. */
export function traitFacetsFor(items: MarketItem[]): { type: string; values: { value: string; count: number }[] }[] {
  const byType = new Map<string, Map<string, number>>();
  for (const item of items) {
    for (const trait of item.traits) {
      const values = byType.get(trait.type) ?? new Map<string, number>();
      values.set(trait.value, (values.get(trait.value) ?? 0) + 1);
      byType.set(trait.type, values);
    }
  }
  return [...byType.entries()]
    .map(([type, values]) => ({
      type,
      values: [...values.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    }))
    .sort((a, b) => a.type.localeCompare(b.type));
}
