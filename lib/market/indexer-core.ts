/**
 * Pure indexer-lite logic: cache shape, chunk planning, event merge and
 * aggregation. No React/RPC imports so it is unit-testable in node.
 * The scanning hook lives in ./indexer.ts.
 */

import { protocolEarnings, type ProtocolEarnings } from "./collection-stats.ts";
import { excludeWashSales } from "./display-core.ts";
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
  /**
   * Events known to have been dropped (storage cap overflow). Any
   * non-zero count downgrades completeness: the range was scanned, but
   * not every event in it is retained, so totals are found-so-far.
   */
  droppedEvents?: number;
  /**
   * Marketplace logs in the scanned range that failed to decode/read.
   * Non-zero downgrades completeness the same way.
   */
  decodeFailures?: number;
  /**
   * Identity of the marketplace contract set this cache was built from
   * (see marketplaceCacheKey). A cache from a different marketplace set
   * must never be read as this one's history. Null for legacy caches
   * written before keying existed.
   */
  marketplaceKey?: string | null;
};

export const INDEX_STORAGE_KEY = "pluco:index:v1";
/** Cap stored events so localStorage stays usable; oldest dropped first. */
export const MAX_INDEXED_EVENTS = 5000;
/** Chunks attempted per scan session; the rest resumes next visit. */
export const MAX_CHUNKS_PER_SESSION = 24;
export const INITIAL_CHUNK_BLOCKS = 100_000;
export const MIN_CHUNK_BLOCKS = 500;

export function emptyIndex(): IndexCache {
  return {
    version: 1,
    scannedFrom: 1,
    scannedTo: 0,
    deploymentBlock: null,
    events: [],
    updatedAt: 0,
    droppedEvents: 0,
    decodeFailures: 0,
    marketplaceKey: null,
  };
}

/** Stable identity for a marketplace contract set (order/case-insensitive). */
export function marketplaceCacheKey(addresses: readonly (string | null | undefined)[]): string {
  const cleaned = [...new Set(addresses.filter(Boolean).map((a) => String(a).trim().toLowerCase()))].sort();
  return cleaned.join(",");
}

/** localStorage key for one marketplace set's index cache. */
export function indexStorageKey(addresses: readonly (string | null | undefined)[]): string {
  const key = marketplaceCacheKey(addresses);
  return key ? INDEX_STORAGE_KEY + ":" + key : INDEX_STORAGE_KEY;
}

/**
 * Parse a stored index cache; anything unusable parses to empty. When
 * `expectedMarketplaceKey` is given, a cache built for a different
 * marketplace set (or a legacy unkeyed cache) parses to empty rather
 * than being read as this marketplace's history.
 */
export function parseIndexCache(raw: unknown, expectedMarketplaceKey?: string): IndexCache {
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
  const marketplaceKey = typeof row.marketplaceKey === "string" && row.marketplaceKey ? row.marketplaceKey : null;
  if (expectedMarketplaceKey !== undefined && marketplaceKey !== expectedMarketplaceKey) return emptyIndex();
  const allEvents = Array.isArray(row.events)
    ? (row.events.filter((e) => e && typeof e === "object" && typeof (e as ActivityEvent).id === "string") as IndexedEvent[])
    : [];
  const count = (v: unknown) => {
    const n = num(v);
    return n === null ? 0 : Math.max(0, Math.floor(n));
  };
  return {
    version: 1,
    scannedFrom,
    scannedTo,
    deploymentBlock: num(row.deploymentBlock),
    events: allEvents.slice(-MAX_INDEXED_EVENTS),
    updatedAt: num(row.updatedAt) ?? 0,
    // Truncating an over-cap stored list is a known drop, counted here.
    droppedEvents: count(row.droppedEvents) + Math.max(0, allEvents.length - MAX_INDEXED_EVENTS),
    decodeFailures: count(row.decodeFailures),
    marketplaceKey,
  };
}

/** Merge event lists, deduped by id, newest first. Pure. */
export function mergeEvents(existing: IndexedEvent[], incoming: IndexedEvent[]): IndexedEvent[] {
  return mergeEventsWithDropped(existing, incoming).events;
}

/**
 * Merge, reporting how many unique events the storage cap dropped.
 * Callers persist the count (plus any prior count) so completeness can
 * downgrade instead of silently presenting a truncated history.
 */
export function mergeEventsWithDropped(
  existing: IndexedEvent[],
  incoming: IndexedEvent[],
  priorDropped = 0
): { events: IndexedEvent[]; droppedEvents: number } {
  const byId = new Map<string, IndexedEvent>();
  for (const event of [...existing, ...incoming]) byId.set(event.id, event);
  const sorted = [...byId.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return {
    events: sorted.slice(0, MAX_INDEXED_EVENTS),
    droppedEvents: Math.max(0, Math.floor(priorDropped)) + Math.max(0, sorted.length - MAX_INDEXED_EVENTS),
  };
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

/** How fresh scannedTo must be before figures may be called lifetime. */
export const LIFETIME_MAX_AGE_MS = 15 * 60_000;

export type CompletenessOptions = {
  /** Current chain head, when known: scannedTo must reach it. */
  latestBlock?: number | null;
  /** Clock override for tests. */
  now?: number;
  maxAgeMs?: number;
};

/**
 * True only when figures may honestly be called lifetime totals:
 * coverage reaches deployment, nothing was dropped or failed to decode,
 * the retained set is under the storage cap, and scannedTo is fresh
 * (recently updated, and at the known head when one is supplied). A
 * complete-but-stale cache is "lifetime through scannedTo", not current
 * lifetime — callers label it that way via lifetimeFreshness.
 */
export function isComplete(
  cache: Pick<IndexCache, "scannedFrom" | "scannedTo" | "deploymentBlock" | "updatedAt" | "events"> &
    Partial<Pick<IndexCache, "droppedEvents" | "decodeFailures">>,
  options: CompletenessOptions = {}
): boolean {
  if (cache.deploymentBlock === null || cache.scannedFrom > cache.deploymentBlock) return false;
  if (cache.scannedTo < cache.scannedFrom) return false;
  if ((cache.droppedEvents ?? 0) > 0 || (cache.decodeFailures ?? 0) > 0) return false;
  // At the cap, older events may have been evicted without a count.
  if (cache.events.length >= MAX_INDEXED_EVENTS) return false;
  const now = options.now ?? Date.now();
  const maxAge = options.maxAgeMs ?? LIFETIME_MAX_AGE_MS;
  if (!cache.updatedAt || now - cache.updatedAt > maxAge) return false;
  if (options.latestBlock != null && cache.scannedTo < options.latestBlock) return false;
  return true;
}

export type LifetimeFreshness = {
  /** Coverage reaches deployment with nothing dropped/undecoded. */
  completeThroughScannedTo: boolean;
  /** Blocks between scannedTo and the known head; null when head unknown. */
  behindBlocks: number | null;
  /** Age of the last scan update in ms; null when never updated. */
  ageMs: number | null;
  droppedEvents: number;
  decodeFailures: number;
};

/** Freshness/coverage facts for honest lifetime labelling. Pure. */
export function lifetimeFreshness(
  cache: IndexCache,
  latestBlock?: number | null,
  now: number = Date.now()
): LifetimeFreshness {
  return {
    completeThroughScannedTo:
      cache.deploymentBlock !== null &&
      cache.scannedFrom <= cache.deploymentBlock &&
      cache.scannedTo >= cache.scannedFrom &&
      (cache.droppedEvents ?? 0) === 0 &&
      (cache.decodeFailures ?? 0) === 0 &&
      cache.events.length < MAX_INDEXED_EVENTS,
    behindBlocks: latestBlock != null && cache.scannedTo >= cache.scannedFrom
      ? Math.max(0, latestBlock - cache.scannedTo)
      : null,
    ageMs: cache.updatedAt ? Math.max(0, now - cache.updatedAt) : null,
    droppedEvents: cache.droppedEvents ?? 0,
    decodeFailures: cache.decodeFailures ?? 0,
  };
}

/**
 * 0-100 coverage of deployment..scannedTo, or null when unknown. Dropped
 * or undecoded events cap the figure below 100: the range was scanned,
 * but the retained history is not complete.
 */
export function coveragePercent(cache: IndexCache): number | null {
  if (cache.deploymentBlock === null || cache.scannedTo < cache.scannedFrom) return null;
  const total = cache.scannedTo - cache.deploymentBlock + 1;
  if (total <= 0) return 100;
  const covered = cache.scannedTo - Math.max(cache.scannedFrom, cache.deploymentBlock) + 1;
  const percent = Math.min(100, Math.max(0, (covered / total) * 100));
  const incomplete = (cache.droppedEvents ?? 0) > 0 || (cache.decodeFailures ?? 0) > 0 || cache.events.length >= MAX_INDEXED_EVENTS;
  return incomplete ? Math.min(percent, 99.9) : percent;
}

export type LifetimeStats = ProtocolEarnings & {
  byCollection: Map<string, { sales: number; volumeEth: number; lastSaleEth: number | null }>;
};

/**
 * Aggregate sales/volume/fees/royalties from indexed events. Wash/self
 * sales are excluded from the totals and the per-collection rows alike.
 * Pure.
 */
export function aggregateLifetime(events: IndexedEvent[]): LifetimeStats {
  const base = protocolEarnings(events);
  const byCollection = new Map<string, { sales: number; volumeEth: number; lastSaleEth: number | null }>();
  for (const event of excludeWashSales(events)) {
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

