/**
 * Collection statistics derived only from real marketplace data.
 *
 * Sale volume and counts come from indexed onchain activity events (the
 * recent window readMarketActivity returns), never from estimates. Anything
 * the chain does not report stays null and renders as a dash.
 */

import { excludeWashSales } from "./display-core.ts";
import type { ActivityEvent, MarketItem } from "./types";

/** Active listings scanned per marketplace when building the catalog. */
const CATALOG_SCAN_CAP_PER_MARKETPLACE = 220;

/** Disclosure for any count/floor derived from the capped catalog scan. */
export const CATALOG_SCAN_NOTE =
  `Counts and floors cover the newest ${CATALOG_SCAN_CAP_PER_MARKETPLACE} active listings scanned per marketplace; older active listings beyond that scan are not included.`;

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

/**
 * Per-collection sale stats from activity events, keyed by collection
 * address. Wash/self sales are excluded here so every caller (recent
 * window and lifetime alike) gets the same honest volume; callers that
 * already filtered are unaffected.
 */
export function activityStatsByCollection(
  events: ActivityEvent[]
): Map<string, CollectionActivityStats> {
  const stats = new Map<string, CollectionActivityStats>();
  for (const event of excludeWashSales(events)) {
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

export type ProtocolEarnings = {
  /** Completed sales (Sold + accepted offers) in the activity window. */
  sales: number;
  /** Sum of sale prices in the window, ETH. */
  volumeEth: number;
  /**
   * Sum of the marketplace fee amounts recorded in the sale events, ETH —
   * fees credited to the treasury in the window, not an estimate from
   * volume and not a treasury balance.
   */
  feesEth: number;
  /** Sum of the royalty amounts recorded in the sale events, ETH. */
  royaltiesEth: number;
};

/** Disclosure for protocol-earnings figures derived from the activity window. */
export const PROTOCOL_EARNINGS_NOTE =
  "Fees and royalties are the amounts recorded in the marketplace sale events themselves, summed over only the " +
  ACTIVITY_WINDOW_LABEL +
  ". Lifetime totals would need an indexer over every block since deployment, so they are not claimed here.";

/**
 * Protocol earnings from activity events: only sale events count, and only
 * finite amounts are summed (a missing/null/non-finite price, fee or
 * royalty contributes nothing rather than being estimated). Wash/self
 * sales are excluded from every figure, fees and royalties included, so
 * self-trading cannot inflate protocol earnings. Pure — the caller owns
 * the honest window labelling (ACTIVITY_WINDOW_LABEL).
 */
export function protocolEarnings(events: ActivityEvent[]): ProtocolEarnings {
  const earnings: ProtocolEarnings = { sales: 0, volumeEth: 0, feesEth: 0, royaltiesEth: 0 };
  for (const event of excludeWashSales(events)) {
    if (event.kind !== "sale") continue;
    earnings.sales += 1;
    if (event.priceEth !== null && Number.isFinite(event.priceEth)) {
      earnings.volumeEth += event.priceEth;
    }
    if (event.feeEth !== null && event.feeEth !== undefined && Number.isFinite(event.feeEth)) {
      earnings.feesEth += event.feeEth;
    }
    if (
      event.royaltyEth !== null &&
      event.royaltyEth !== undefined &&
      Number.isFinite(event.royaltyEth)
    ) {
      earnings.royaltiesEth += event.royaltyEth;
    }
  }
  return earnings;
}
