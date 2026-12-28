/**
 * Pure alert derivation + seen-state parsing. No React/RPC imports so it
 * is unit-testable in node. The polling hook lives in ./alerts.ts.
 */

import type { ActivityEvent } from "./market/types.ts";

export type Alert = {
  id: string;
  kind: ActivityEvent["kind"];
  itemId: string;
  collectionName: string;
  tokenId: string;
  priceEth: number | null;
  at: number | null;
  reason: "watched" | "yours";
  text: string;
};

export const ALERTS_SEEN_KEY = "pluco:alerts-seen:v1";
export const ALERT_POLL_MS = 90_000;

const KIND_TEXT: Record<string, string> = {
  sale: "sold for",
  offer: "got an offer of",
  update: "price changed to",
  list: "was listed at",
  cancel: "was delisted (was",
  mint: "was minted",
};

/**
 * Derive alerts from activity events: watched items (any sale/offer/
 * price-change/listing) plus events involving the connected account as
 * seller/bidder/buyer. Pure.
 */
export function deriveAlerts(
  events: ActivityEvent[],
  watchedIds: readonly string[],
  account: string | null
): Alert[] {
  const watched = new Set(watchedIds.map((id) => id.toLowerCase()));
  const me = account?.toLowerCase() ?? null;
  const alerts: Alert[] = [];
  for (const event of events) {
    if (!["sale", "offer", "update", "list", "cancel"].includes(event.kind)) continue;
    const isWatched = watched.has(event.itemId.toLowerCase());
    const mine =
      me !== null &&
      ((event.from && event.from.toLowerCase() === me) || (event.to && event.to.toLowerCase() === me));
    if (!isWatched && !mine) continue;
    const price = event.priceEth !== null ? ` ${event.priceEth} ETH` : "";
    alerts.push({
      id: event.id,
      kind: event.kind,
      itemId: event.itemId,
      collectionName: event.collectionName,
      tokenId: String(event.tokenId),
      priceEth: event.priceEth,
      at: event.at,
      reason: mine ? "yours" : "watched",
      text: `${event.collectionName} #${event.tokenId} ${KIND_TEXT[event.kind] ?? event.kind}${event.kind === "cancel" ? price + ")" : price}`,
    });
  }
  return alerts;
}

export function parseSeen(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(-500) : [];
  } catch {
    return [];
  }
}

export function unseenAlerts(alerts: Alert[], seen: readonly string[]): Alert[] {
  const set = new Set(seen);
  return alerts.filter((alert) => !set.has(alert.id));
}

