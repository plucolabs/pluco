/**
 * Collection statistics derived only from real marketplace data.
 *
 * Sale volume and counts come from indexed onchain activity events (the
 * recent window readMarketActivity returns), never from estimates. Anything
 * the chain does not report stays null and renders as a dash.
 */

import { excludeWashSales } from "./display-core.ts";
import type { CollectionActivityStats as BaseCollectionActivityStats, ProtocolEarnings } from "@plucolabs/pluco-types";
import type { ActivityEvent, MarketItem } from "./types.ts";

export type { ProtocolEarnings } from "@plucolabs/pluco-types";

/**
 * Sale stats with last sale tracked per currency plus the newest sale in
 * any currency. lastSaleEth is the newest ETH sale only; a newer USDC
 * sale sets lastSaleUsdc (raw micro-USDC) and the lastSaleAmount /
 * lastSalePaymentToken / lastSaleSymbol triple, and lastSaleAt always
 * stamps the newest priced sale whatever its currency — a USDC sale is
 * never invisible and never dressed up as ETH.
 */
export type CollectionActivityStats = BaseCollectionActivityStats & {
  lastSaleUsdc?: string | null;
  lastSaleUsdcAt?: number | null;
  lastSaleAmount?: string | null;
  lastSalePaymentToken?: string | null;
  lastSaleSymbol?: "ETH" | "USDC" | null;
};

/** Active listings scanned per marketplace when building the catalog. */
const CATALOG_SCAN_CAP_PER_MARKETPLACE = 220;

/** Disclosure for any count/floor derived from the capped catalog scan. */
export const CATALOG_SCAN_NOTE =
  "Counts and floors are from recent listings; older active listings are not included.";

/** Blocks read per activity window (Base mints a block about every 2 seconds). */
export const ACTIVITY_WINDOW_BLOCKS = 2000;

/** Honest label for the activity window: 2,000 blocks x ~2s is about 66 minutes. */
export const ACTIVITY_WINDOW_LABEL = "last ~66 minutes";

/** Disclosure for sales/volume derived from the activity window. */
export const ACTIVITY_STATS_NOTE =
  "Sales and volume cover only the " + ACTIVITY_WINDOW_LABEL + " \u2014 not a lifetime total.";

export const EMPTY_ACTIVITY_STATS: BaseCollectionActivityStats = {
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
  const ethLastAt = new Map<string, number>();
  for (const event of excludeWashSales(events)) {
    if (event.kind !== "sale") continue;
    const key = collectionKeyOf(event.itemId);
    const row = stats.get(key) ?? { ...EMPTY_ACTIVITY_STATS };
    row.sales += 1;
    const ethPriced = event.priceEth !== null && Number.isFinite(event.priceEth);
    const amountPriced = typeof event.priceAmount === "string" && /^\d+$/.test(event.priceAmount);
    if (ethPriced) row.volumeEth += event.priceEth as number;
    // Per-currency last sale: each currency's newest is tracked on its
    // own clock, so an older ETH sale never overwrites a newer USDC
    // sale (or vice versa) as "the" last sale.
    if (ethPriced && (row.lastSaleEth === null || (event.at ?? 0) >= (ethLastAt.get(key) ?? -Infinity))) {
      row.lastSaleEth = event.priceEth;
      ethLastAt.set(key, event.at ?? 0);
    }
    if (!ethPriced && amountPriced && event.paymentSymbol === "USDC" &&
        (row.lastSaleUsdc == null || (event.at ?? 0) >= (row.lastSaleUsdcAt ?? -Infinity))) {
      row.lastSaleUsdc = event.priceAmount;
      row.lastSaleUsdcAt = event.at;
    }
    // Newest priced sale in any currency.
    if ((ethPriced || amountPriced) &&
        (row.lastSaleAt === null || (event.at ?? 0) >= row.lastSaleAt)) {
      const isNewestOverall = row.lastSaleAt === null || (event.at ?? 0) >= row.lastSaleAt;
      if (isNewestOverall && (!ethPriced || row.lastSaleAmount !== undefined)) {
        row.lastSaleAmount = amountPriced ? event.priceAmount : null;
        row.lastSalePaymentToken = event.paymentToken ?? null;
        row.lastSaleSymbol = ethPriced ? "ETH" : event.paymentSymbol ?? null;
      }
      row.lastSaleAt = event.at;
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

/** A listed item in any currency: ETH price, ERC-20 amount, or listing id. */
export function isListedItem(item: Pick<MarketItem, "listingId" | "priceEth"> & Partial<Pick<MarketItem, "priceAmount">>): boolean {
  return item.listingId != null || item.priceEth !== null ||
    (typeof item.priceAmount === "string" && /^\d+$/.test(item.priceAmount));
}

/** Distinct sellers among listed items (USDC listings included). */
export function distinctSellers(items: MarketItem[]): number {
  const sellers = new Set<string>();
  for (const item of items) {
    if (isListedItem(item) && item.seller) sellers.add(item.seller.toLowerCase());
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

/** Disclosure for protocol-earnings figures derived from the activity window. */
export const PROTOCOL_EARNINGS_NOTE =
  "Fees and royalties are summed from marketplace sale events over the " +
  ACTIVITY_WINDOW_LABEL +
  ", not lifetime totals.";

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
