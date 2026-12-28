/**
 * Pure display/decision helpers shared by market surfaces: wash-sale
 * exclusion for stats, buy preflight money math, exact-wei cheapest
 * selection, and the one offers-disabled message. No React/RPC imports,
 * so these are unit-tested directly.
 */

import type { ActivityEvent } from "./types.ts";

/** The single message shown wherever offers are config-disabled. */
export const OFFERS_DISABLED_MESSAGE =
  "Offers are unavailable until the unified onchain offer system is deployed and verified.";

/** Disclosure attached to any volume/sales figure that excludes wash sales. */
export const WASH_EXCLUSION_NOTE =
  "Self-sales (seller = buyer) are excluded from volume and sales counts.";

/**
 * A wash/self sale: the seller bought their own listing. Only a sale with
 * both parties known and equal (case-insensitive) counts; unknown parties
 * are never assumed wash.
 */
export function isWashSale(event: Pick<ActivityEvent, "kind" | "from" | "to">): boolean {
  return (
    event.kind === "sale" &&
    Boolean(event.from) &&
    Boolean(event.to) &&
    event.from!.toLowerCase() === event.to!.toLowerCase()
  );
}

/** Events with wash sales removed, for volume/sales/ranking stats. */
export function excludeWashSales<T extends Pick<ActivityEvent, "kind" | "from" | "to">>(events: readonly T[]): T[] {
  return events.filter((event) => !isWashSale(event));
}

export type BuyPreflight = {
  /** Price + estimated gas (gas 0 when the estimate is unknown). */
  neededWei: bigint;
  /** max(0, needed - balance). Zero means the balance covers it. */
  shortfallWei: bigint;
  /** Balance covers price + known gas estimate. */
  ok: boolean;
  /** False when no gas estimate was available (needed is price-only). */
  gasKnown: boolean;
};

/**
 * Balance check before signing a buy: price plus the gas estimate, all in
 * exact wei. A null gas estimate never invents a number — the shortfall is
 * then price-only and `gasKnown` says so.
 */
export function buyPreflight(balanceWei: bigint, priceWei: bigint, gasWei: bigint | null): BuyPreflight {
  const gasKnown = gasWei !== null && gasWei >= 0n;
  const neededWei = priceWei + (gasKnown ? (gasWei as bigint) : 0n);
  const shortfallWei = neededWei > balanceWei ? neededWei - balanceWei : 0n;
  return { neededWei, shortfallWei, ok: shortfallWei === 0n, gasKnown };
}

/**
 * Cheapest row by exact wei price (bigint compare, never float ETH, so two
 * prices that round to the same float still order correctly). Ties keep
 * the first row. Rows without a price are skipped.
 */
export function cheapestByPriceWei<T extends { priceWei: string | null }>(rows: readonly T[]): T | null {
  let best: T | null = null;
  let bestWei: bigint | null = null;
  for (const row of rows) {
    if (row.priceWei === null) continue;
    let wei: bigint;
    try {
      wei = BigInt(row.priceWei);
    } catch {
      continue;
    }
    if (bestWei === null || wei < bestWei) {
      best = row;
      bestWei = wei;
    }
  }
  return best;
}

/** True when `candidateWei` is strictly cheaper than the current pick. */
export function isCheaperWei(candidateWei: string, currentWei: string | null): boolean {
  if (currentWei === null) return true;
  try {
    return BigInt(candidateWei) < BigInt(currentWei);
  } catch {
    return false;
  }
}
