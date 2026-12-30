/**
 * Pure structure helpers for the OpenSea-shaped surfaces (home / explore /
 * rankings / activity / collection / item / profile / studio).
 *
 * Everything here is dependency-free so the honesty rules — what may be
 * indexed, when a count is only a capped-scan lower bound, when a failed
 * read must render as unknown instead of zero, and which offers belong on
 * a profile — are unit-testable without a browser or a chain read.
 */

/** Registry state of a collection page, as actually read. */
export type CollectionRegistryState =
  | "registered-active"
  | "registered-inactive"
  | "unregistered"
  | "unknown";

/**
 * Search-index policy for a collection page. Only a collection the
 * registry confirms as registered and active is indexable. An
 * unregistered contract still gets its full first-class page for anyone
 * with the direct link (imported collections are treated like any other),
 * a delisted collection keeps its page for holders, and an unreadable
 * registry state must never mint an indexable soft-404 — all three stay
 * out of search indexes until the registry says otherwise.
 */
export function collectionIndexable(state: CollectionRegistryState): boolean {
  return state === "registered-active";
}

export function collectionRegistryState(input: {
  registered: boolean | null;
  active: boolean | null;
}): CollectionRegistryState {
  if (input.registered === null) return "unknown";
  if (!input.registered) return "unregistered";
  return input.active ? "registered-active" : "registered-inactive";
}

/**
 * A count read from a capped scan is a lower bound, never the total.
 * When the scan bound was hit the label carries a trailing "+" so
 * "220 listed" cannot be read as the whole market; the surrounding copy
 * names the scan. An uncapped count is shown plainly.
 */
export function scanCountLabel(count: number, scanBoundHit: boolean | null | undefined): string {
  const safe = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return scanBoundHit ? safe.toLocaleString("en-US") + "+" : safe.toLocaleString("en-US");
}

/**
 * Display value for a catalog-derived count. A failed source read with
 * nothing usable to show is unknown ("—"), never a measured zero; a
 * successful read of an empty set is a real "0".
 */
export function catalogCountDisplay(input: {
  loading: boolean;
  /** The specific source this count depends on failed. */
  sourceFailed: boolean;
  /** A previous good read is being shown despite the failure. */
  hasUsableData: boolean;
  count: number;
  scanBoundHit?: boolean | null;
}): string {
  if (input.loading && !input.hasUsableData) return "—";
  if (input.sourceFailed && !input.hasUsableData) return "—";
  return scanCountLabel(input.count, input.scanBoundHit);
}

/** Split a watchlist into favorited items and favorited collections. */
export function splitFavorites(ids: readonly string[]): {
  itemIds: string[];
  collectionAddresses: string[];
} {
  const itemIds: string[] = [];
  const collectionAddresses: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id) continue;
    const match = /^collection:(0x[a-fA-F0-9]{40})$/.exec(id);
    if (match) collectionAddresses.push(match[1].toLowerCase());
    else itemIds.push(id);
  }
  return { itemIds, collectionAddresses };
}

export type ProfileOfferRow = {
  id: string;
  /** Empty string means a collection-wide offer. */
  itemId: string;
  collectionKey: string;
  from: string | null;
};

/**
 * Offers for a profile's Offers tab, split the way a marketplace profile
 * shows them: offers this address made, and offers received on tokens it
 * owns (item offers on owned tokens, plus collection-wide offers on
 * collections it created). An offer never appears in both lists, and a
 * collection-wide offer on somebody else's collection is not "received"
 * just because the address owns one token in it — that bid is for any
 * token, so only the collection's creator side is shown it as received
 * alongside item-specific bids on owned tokens.
 */
export function profileOffers<T extends ProfileOfferRow>(
  offers: readonly T[],
  address: string,
  ownedItemIds: readonly string[],
  createdCollectionKeys: readonly string[]
): { made: T[]; received: T[] } {
  const who = address.trim().toLowerCase();
  const owned = new Set(ownedItemIds.map((id) => id.toLowerCase()));
  const created = new Set(createdCollectionKeys.map((key) => key.toLowerCase()));
  const made: T[] = [];
  const received: T[] = [];
  for (const offer of offers) {
    if (offer.from && offer.from.toLowerCase() === who) {
      made.push(offer);
      continue;
    }
    const itemHit = offer.itemId !== "" && owned.has(offer.itemId.toLowerCase());
    const collectionHit = offer.itemId === "" && created.has(offer.collectionKey.toLowerCase());
    if (itemHit || collectionHit) received.push(offer);
  }
  return { made, received };
}

/**
 * Lifetime-history labelling, kept consistent between a section heading,
 * its stat labels and its note. "Lifetime" may only be claimed when the
 * scan is complete through deployment AND current (or complete through
 * the last scanned block, in which case every label says "through last
 * update", not a bare lifetime). A complete scan that found zero events
 * is a measured zero, not unknown.
 */
export type LifetimeLabelling = {
  heading: string;
  statSuffix: "" | " (found so far)" | " (through last update)";
  /** True when a zero-event result is a measured zero. */
  zeroIsMeasured: boolean;
};

export function lifetimeLabelling(input: {
  complete: boolean;
  completeThroughScannedTo: boolean;
  current: boolean;
}): LifetimeLabelling {
  if (input.complete && input.current) {
    return { heading: "Lifetime totals", statSuffix: "", zeroIsMeasured: true };
  }
  if (input.completeThroughScannedTo) {
    return {
      heading: "Lifetime totals (through last update)",
      statSuffix: " (through last update)",
      zeroIsMeasured: true,
    };
  }
  return {
    heading: "Lifetime totals (building)",
    statSuffix: " (found so far)",
    zeroIsMeasured: false,
  };
}

/**
 * Creator checklist scope. The first milestone is personal (this wallet
 * has a collection at all); the rest belong to one selected collection.
 * Mixing them into one "x of 4 done" without naming the scope made a
 * finished collection look like a finished creator, and an unfinished
 * second collection invisible. Steps therefore carry their scope, and
 * completion is reported per scope.
 */
export type ChecklistStep = {
  scope: "personal" | "collection";
  label: string;
  /** null = could not be read; never presented as not-done. */
  done: boolean | null;
};

export function checklistSummary(steps: readonly ChecklistStep[]): {
  personalDone: number;
  personalTotal: number;
  collectionDone: number;
  collectionTotal: number;
  /** Every readable step done and none unknown. */
  allDone: boolean;
} {
  const personal = steps.filter((step) => step.scope === "personal");
  const collection = steps.filter((step) => step.scope === "collection");
  return {
    personalDone: personal.filter((step) => step.done === true).length,
    personalTotal: personal.length,
    collectionDone: collection.filter((step) => step.done === true).length,
    collectionTotal: collection.length,
    allDone: steps.length > 0 && steps.every((step) => step.done === true),
  };
}

/**
 * "Every supported chain" reads as every chain that exists. Name the
 * actual scope: the EVM chains PLUCO supports, counted from the chain
 * list itself so the copy cannot drift from the code.
 */
export function supportedEvmChainsLabel(chainCount: number): string {
  return "the " + chainCount + " EVM chains PLUCO supports";
}
