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
  reason: "watched" | "yours" | "collection";
  /** True when this listing/price-change undercuts every earlier list price for the collection in the window. */
  floorDrop?: boolean;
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
  const watchedCollections = new Set(
    watchedIds
      .map((id) => id.trim().toLowerCase())
      .filter((id) => id.startsWith("collection:"))
      .map((id) => id.slice("collection:".length))
  );
  const me = account?.toLowerCase() ?? null;

  // Floor-drop detection per watched collection: walk list/update events
  // oldest-first; an event priced below every earlier list price in the
  // window is a new floor. Window-relative only — the copy says so.
  const floorDrops = new Map<string, number>();
  if (watchedCollections.size) {
    const chronological = [...events].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    const bestByCollection = new Map<string, number>();
    for (const event of chronological) {
      const collection = event.itemId.split(":")[0]?.toLowerCase();
      if (!collection || !watchedCollections.has(collection)) continue;
      if ((event.kind !== "list" && event.kind !== "update") || event.priceEth === null) continue;
      const best = bestByCollection.get(collection);
      if (best !== undefined && event.priceEth < best) floorDrops.set(event.id, best);
      if (best === undefined || event.priceEth < best) bestByCollection.set(collection, event.priceEth);
    }
  }

  const alerts: Alert[] = [];
  for (const event of events) {
    if (!["sale", "offer", "update", "list", "cancel"].includes(event.kind)) continue;
    const isWatched = watched.has(event.itemId.toLowerCase());
    const collection = event.itemId.split(":")[0]?.toLowerCase();
    const inWatchedCollection = Boolean(collection && watchedCollections.has(collection));
    const mine =
      me !== null &&
      ((event.from && event.from.toLowerCase() === me) || (event.to && event.to.toLowerCase() === me));
    if (!isWatched && !inWatchedCollection && !mine) continue;
    const price = event.priceEth !== null ? ` ${event.priceEth} ETH` : "";
    const priorFloor = floorDrops.get(event.id);
    alerts.push({
      id: event.id,
      kind: event.kind,
      itemId: event.itemId,
      collectionName: event.collectionName,
      tokenId: String(event.tokenId),
      priceEth: event.priceEth,
      at: event.at,
      reason: mine ? "yours" : isWatched ? "watched" : "collection",
      floorDrop: priorFloor !== undefined,
      text:
        priorFloor !== undefined
          ? `${event.collectionName} floor dropped: #${event.tokenId} listed at ${event.priceEth} ETH (below the ${priorFloor} ETH seen earlier in this window)`
          : `${event.collectionName} #${event.tokenId} ${KIND_TEXT[event.kind] ?? event.kind}${event.kind === "cancel" ? price + ")" : price}`,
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

