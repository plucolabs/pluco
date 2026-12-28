/**
 * Pure navbar search ranking: curated Base tokens (linking their data
 * pages) and catalog collections (ranked by match quality, then registry
 * status, then real indexed volume, then listed count). Also the pure
 * address/item-id pattern routing and duplicate-name detection shared by
 * search results and collection cards. No React/RPC imports.
 */

import type { CuratedToken } from "./tokens.ts";
import type { CollectionSummary } from "./market/types.ts";

function matchScore(query: string, fields: string[]): number {
  const q = query.trim().toLowerCase();
  if (!q) return -1;
  let best = -1;
  for (const field of fields) {
    const f = field.toLowerCase();
    if (f === q) best = Math.max(best, 100);
    else if (f.startsWith(q)) best = Math.max(best, 80);
    else if (f.split(/[^a-z0-9]+/).some((word) => word.startsWith(q))) best = Math.max(best, 60);
    else if (f.includes(q)) best = Math.max(best, 40);
  }
  return best;
}

export function rankTokens(query: string, tokens: readonly CuratedToken[], limit = 5): CuratedToken[] {
  return tokens
    .map((token) => ({ token, score: matchScore(query, [token.symbol, token.name, token.address]) }))
    .filter((row) => row.score >= 0)
    .sort((a, b) => b.score - a.score || a.token.symbol.localeCompare(b.token.symbol))
    .slice(0, limit)
    .map((row) => row.token);
}

/**
 * Registry status derivable from a catalog summary: registered collections
 * carry the registrant (`artist`) from the registry row; listing-only
 * contracts are summarized as unregistered with no registrant.
 */
export function isRegisteredCollection(collection: Pick<CollectionSummary, "artist" | "description">): boolean {
  return Boolean(collection.artist) && !collection.description.startsWith("Unregistered");
}

/** Normalized name key for duplicate detection (case/space-insensitive). */
export function collectionNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Keys of collections whose name is shared by another collection at a
 * different contract — the impersonation/duplicate flag shown on cards
 * and search results.
 */
export function duplicateNameKeys(collections: readonly CollectionSummary[]): Set<string> {
  const byName = new Map<string, Set<string>>();
  for (const collection of collections) {
    const name = collectionNameKey(collection.name);
    if (!name) continue;
    const keys = byName.get(name) ?? new Set<string>();
    keys.add(collection.key.toLowerCase());
    byName.set(name, keys);
  }
  const duplicates = new Set<string>();
  for (const collection of collections) {
    const keys = byName.get(collectionNameKey(collection.name));
    if (keys && keys.size > 1) duplicates.add(collection.key.toLowerCase());
  }
  return duplicates;
}

export function rankCollections(
  query: string,
  collections: readonly CollectionSummary[],
  limit = 5
): CollectionSummary[] {
  const q = query.trim().toLowerCase();
  const duplicates = duplicateNameKeys(collections);
  return collections
    .map((collection) => ({
      collection,
      score: matchScore(query, [collection.name, collection.category, collection.address ?? ""]),
      // An exact contract-address query always wins outright.
      exactAddress: Boolean(collection.address) && collection.address!.toLowerCase() === q,
      registered: isRegisteredCollection(collection),
      duplicate: duplicates.has(collection.key.toLowerCase()),
    }))
    .filter((row) => (row.score >= 0 || row.exactAddress) && row.collection.address)
    .sort((a, b) => {
      if (a.exactAddress !== b.exactAddress) return a.exactAddress ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      // Among equal matches (notably exact-name duplicates) an unregistered
      // copy never outranks the registered collection on washable volume
      // alone; registry status decides before volume.
      if (a.registered !== b.registered) return a.registered ? -1 : 1;
      if (a.duplicate && b.duplicate && a.score >= 100) {
        // Exact-name duplicates: listed depth before volume, so a thin
        // copy cannot buy the top slot with self-sales.
        const listed = b.collection.listedCount - a.collection.listedCount;
        if (listed !== 0) return listed;
      }
      return (
        (b.collection.volumeEth ?? -1) - (a.collection.volumeEth ?? -1) ||
        b.collection.listedCount - a.collection.listedCount ||
        a.collection.name.localeCompare(b.collection.name) ||
        a.collection.key.localeCompare(b.collection.key)
      );
    })
    .slice(0, limit)
    .map((row) => row.collection);
}

export type SearchRoute =
  | { kind: "item"; href: string; label: string }
  | { kind: "collection"; href: string; label: string }
  | { kind: "profile"; href: string; label: string };

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const ITEM_ID_RE = /^(0x[a-fA-F0-9]{40}):(\d+)$/;

/**
 * Direct routing for pasted patterns: "<contract>:<tokenId>" opens the
 * item, a bare contract address opens its collection (exact-address
 * search), and the same address can be opened as a profile. Returns null
 * for ordinary text queries.
 */
export function searchPatternRoutes(query: string): SearchRoute[] | null {
  const q = query.trim();
  const item = ITEM_ID_RE.exec(q);
  if (item) {
    const id = item[1].toLowerCase() + ":" + BigInt(item[2]).toString();
    return [{ kind: "item", href: "/items/" + encodeURIComponent(id) + "/", label: "Open item " + id }];
  }
  if (ADDRESS_RE.test(q)) {
    const address = q.toLowerCase();
    return [
      { kind: "collection", href: "/collections/" + address + "/", label: "Open collection at " + address },
      { kind: "profile", href: "/profile/view/?address=" + address, label: "Open profile " + address },
    ];
  }
  return null;
}
