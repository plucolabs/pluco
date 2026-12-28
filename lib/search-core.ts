/**
 * Pure navbar search ranking: curated Base tokens (linking their data
 * pages) and catalog collections (ranked by match quality, then real
 * indexed volume, then listed count). No React/RPC imports.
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

export function rankCollections(
  query: string,
  collections: readonly CollectionSummary[],
  limit = 5
): CollectionSummary[] {
  return collections
    .map((collection) => ({
      collection,
      score: matchScore(query, [collection.name, collection.category, collection.address ?? ""]),
    }))
    .filter((row) => row.score >= 0 && row.collection.address)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.collection.volumeEth ?? -1) - (a.collection.volumeEth ?? -1) ||
        b.collection.listedCount - a.collection.listedCount ||
        a.collection.name.localeCompare(b.collection.name)
    )
    .slice(0, limit)
    .map((row) => row.collection);
}
