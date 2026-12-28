/**
 * Pure indexer-lite logic: cache shape, chunk planning, event merge and
 * aggregation. No React/RPC imports so it is unit-testable in node.
 * The scanning hook lives in ./indexer.ts.
 */

import { protocolEarnings, type ProtocolEarnings } from "./collection-stats.ts";
import type { ActivityEvent } from "./types.ts";

export type IndexedEvent = ActivityEvent & { blockNumber?: number };

export type IndexCache = {
  version: 1;
  /** Contiguous scanned range, inclusive. scannedFrom > scannedTo = empty. */
  scannedFrom: number;
  scannedTo: number;
  deploymentBlock: number | null;
  events: IndexedEvent[];
  updatedAt: number;
};

export const INDEX_STORAGE_KEY = "pluco:index:v1";
/** Cap stored events so localStorage stays usable; oldest dropped first. */
export const MAX_INDEXED_EVENTS = 5000;
/** Chunks attempted per scan session; the rest resumes next visit. */
export const MAX_CHUNKS_PER_SESSION = 24;
export const INITIAL_CHUNK_BLOCKS = 100_000;
export const MIN_CHUNK_BLOCKS = 500;

export function emptyIndex(): IndexCache {
  return { version: 1, scannedFrom: 1, scannedTo: 0, deploymentBlock: null, events: [], updatedAt: 0 };
}

/** Parse a stored index cache; anything unusable parses to empty. */
export function parseIndexCache(raw: unknown): IndexCache {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return emptyIndex();
    try { value = JSON.parse(raw) as unknown; } catch { return emptyIndex(); }
  }
  if (!value || typeof value !== "object") return emptyIndex();
  const row = value as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const scannedFrom = num(row.scannedFrom);
  const scannedTo = num(row.scannedTo);
  if (scannedFrom === null || scannedTo === null) return emptyIndex();
  const events = Array.isArray(row.events)
    ? (row.events.filter((e) => e && typeof e === "object" && typeof (e as ActivityEvent).id === "string") as IndexedEvent[])
    : [];
  return {
    version: 1,
    scannedFrom,
    scannedTo,
    deploymentBlock: num(row.deploymentBlock),
    events: events.slice(-MAX_INDEXED_EVENTS),
    updatedAt: num(row.updatedAt) ?? 0,
  };
}

/** Merge event lists, deduped by id, newest first. Pure. */
export function mergeEvents(existing: IndexedEvent[], incoming: IndexedEvent[]): IndexedEvent[] {
  const byId = new Map<string, IndexedEvent>();
  for (const event of [...existing, ...incoming]) byId.set(event.id, event);
  return [...byId.values()]
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    .slice(0, MAX_INDEXED_EVENTS);
}

/**
 * Next chunk to scan, extending coverage. New blocks above scannedTo are
 * filled first (freshness), then older blocks below scannedFrom
 * (backfill toward deployment). Null when coverage is complete to
 * `latestBlock`. Pure.
 */
export function nextChunk(
  cache: Pick<IndexCache, "scannedFrom" | "scannedTo" | "deploymentBlock">,
  latestBlock: number,
  chunkBlocks: number
): { fromBlock: number; toBlock: number } | null {
  const size = Math.max(1, Math.floor(chunkBlocks));
  if (cache.scannedTo < cache.scannedFrom) {
    // Nothing scanned yet: start at the head, going backwards.
    return { fromBlock: Math.max(0, latestBlock - size + 1), toBlock: latestBlock };
  }
  if (cache.scannedTo < latestBlock) {
    return { fromBlock: cache.scannedTo + 1, toBlock: Math.min(latestBlock, cache.scannedTo + size) };
  }
  const floor = cache.deploymentBlock ?? 0;
  if (cache.scannedFrom > floor) {
    return { fromBlock: Math.max(floor, cache.scannedFrom - size), toBlock: cache.scannedFrom - 1 };
  }
  return null;
}

/** True when coverage reaches deployment: figures may be called lifetime. */
export function isComplete(cache: Pick<IndexCache, "scannedFrom" | "deploymentBlock">): boolean {
  return cache.deploymentBlock !== null && cache.scannedFrom <= cache.deploymentBlock;
}

/** 0-100 coverage of deployment..scannedTo, or null when unknown. */
export function coveragePercent(cache: IndexCache): number | null {
  if (cache.deploymentBlock === null || cache.scannedTo < cache.scannedFrom) return null;
  const total = cache.scannedTo - cache.deploymentBlock + 1;
  if (total <= 0) return 100;
  const covered = cache.scannedTo - Math.max(cache.scannedFrom, cache.deploymentBlock) + 1;
  return Math.min(100, Math.max(0, (covered / total) * 100));
}

export type LifetimeStats = ProtocolEarnings & {
  byCollection: Map<string, { sales: number; volumeEth: number; lastSaleEth: number | null }>;
};

/** Aggregate sales/volume/fees/royalties from indexed events. Pure. */
export function aggregateLifetime(events: IndexedEvent[]): LifetimeStats {
  const base = protocolEarnings(events);
  const byCollection = new Map<string, { sales: number; volumeEth: number; lastSaleEth: number | null }>();
  for (const event of events) {
    if (event.kind !== "sale") continue;
    const key = event.itemId.slice(0, event.itemId.lastIndexOf(":")).toLowerCase();
    const row = byCollection.get(key) ?? { sales: 0, volumeEth: 0, lastSaleEth: null };
    row.sales += 1;
    if (event.priceEth !== null && Number.isFinite(event.priceEth)) {
      row.volumeEth += event.priceEth;
      if (row.lastSaleEth === null) row.lastSaleEth = event.priceEth; // events newest-first
    }
    byCollection.set(key, row);
  }
  return { ...base, byCollection };
}

/** Sale/list price points for one item, oldest first, for charting. Pure. */
export function priceHistoryFor(events: IndexedEvent[], itemId: string): { t: number; p: number; kind: string }[] {
  return events
    .filter((e) => e.itemId === itemId && (e.kind === "sale" || e.kind === "list" || e.kind === "update") && e.priceEth !== null && e.at)
    .map((e) => ({ t: e.at as number, p: e.priceEth as number, kind: e.kind }))
    .sort((a, b) => a.t - b.t);
}

