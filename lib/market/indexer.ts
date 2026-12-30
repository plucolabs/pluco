"use client";

/**
 * Indexer-lite: lifetime marketplace stats without a paid indexer.
 *
 * Free public RPCs cap eth_getLogs ranges hard (measured 2026-12-27:
 * base.drpc.org free plan rejects ranges over 100 blocks; mainnet.base.org
 * rate-limits shared egress with 429s), and the marketplace deployment is
 * ~21M blocks back, so a one-shot lifetime scan is not possible in a
 * browser session. Instead this scans adaptively-sized chunks backwards
 * from the latest block (recent history complete first), caches events +
 * the contiguous scanned range in localStorage, and resumes older chunks
 * on later visits. Every figure derived from it carries its coverage:
 * scannedFrom..scannedTo vs deploymentBlock, partial until
 * scannedFrom <= deploymentBlock. Partial numbers are labelled partial,
 * never presented as lifetime totals, and a failed chunk keeps the last
 * good cache rather than zeroing anything.
 */

import { useEffect, useState } from "react";
import {
  aggregateLifetime,
  coveragePercent,
  emptyIndex,
  indexStorageKey,
  isComplete,
  marketplaceCacheKey,
  mergeEventsWithDropped,
  nextChunk,
  parseIndexCache,
  INITIAL_CHUNK_BLOCKS,
  MAX_CHUNKS_PER_SESSION,
  MIN_CHUNK_BLOCKS,
  type IndexCache,
  type LifetimeStats,
} from "./indexer-core";

export * from "./indexer-core";

/**
 * Cache is keyed to the marketplace contract set it was scanned from:
 * a different set (cutover, config change) reads as empty and rescans,
 * never as this marketplace's history. Legacy unkeyed caches are ignored
 * the same way rather than trusted.
 */
function readCache(addresses: string[]): IndexCache {
  try {
    return parseIndexCache(
      window.localStorage.getItem(indexStorageKey(addresses)),
      marketplaceCacheKey(addresses)
    );
  } catch {
    return emptyIndex();
  }
}

function writeCache(cache: IndexCache, addresses: string[]) {
  try {
    window.localStorage.setItem(indexStorageKey(addresses), JSON.stringify(cache));
  } catch {
    // Storage full/blocked: in-memory state still applies this session.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type IndexState = {
  cache: IndexCache;
  stats: LifetimeStats;
  scanning: boolean;
  /** Last scan error, honest and non-fatal; cached data still shown. */
  error: string | null;
  complete: boolean;
  coverage: number | null;
};

let sharedScan: Promise<void> | null = null;
const listeners = new Set<(cache: IndexCache, scanning: boolean, error: string | null) => void>();
let current: { cache: IndexCache; scanning: boolean; error: string | null } | null = null;

function publish(cache: IndexCache, scanning: boolean, error: string | null) {
  current = { cache, scanning, error };
  for (const listener of listeners) listener(cache, scanning, error);
}

/**
 * One shared background scan per page session. Adaptive chunk size:
 * range/limit errors halve the chunk (floor MIN_CHUNK_BLOCKS), 429-style
 * errors back off, and the session stops after MAX_CHUNKS_PER_SESSION
 * chunks or repeated failures — coverage persists for the next visit.
 */
function startScan() {
  if (sharedScan || typeof window === "undefined") return;
  sharedScan = (async () => {
    let chunkBlocks = INITIAL_CHUNK_BLOCKS;
    let failures = 0;
    let cache = current?.cache ?? emptyIndex();
    try {
      // Dynamic import: activity reads pull ethers; the lifetime scan
      // is background work and must not weigh down browse first-load.
      const { marketplaceAddresses, readMarketActivityRange, readMarketHead } =
        await import("./activity");
      // Resolve the marketplace set first so the cache read is keyed to
      // it; nothing unkeyed is ever published as current history.
      const addresses = await marketplaceAddresses();
      const key = marketplaceCacheKey(addresses);
      cache = readCache(addresses);
      publish(cache, true, null);
      const head = await readMarketHead();
      cache = { ...cache, deploymentBlock: head.deploymentBlock };
      for (let i = 0; i < MAX_CHUNKS_PER_SESSION; i += 1) {
        const chunk = nextChunk(cache, head.latestBlock, chunkBlocks);
        if (!chunk) break;
        try {
          const page = await readMarketActivityRange(chunk.fromBlock, chunk.toBlock);
          if (page.marketplaceKey !== key) {
            // Config changed under the scan: never merge another
            // marketplace set's events into this cache.
            publish(cache, false, "Lifetime scan paused: marketplace configuration changed.");
            return;
          }
          const merged = mergeEventsWithDropped(cache.events, page.events, cache.droppedEvents ?? 0);
          cache = {
            version: 1,
            scannedFrom: cache.scannedTo < cache.scannedFrom ? chunk.fromBlock : Math.min(cache.scannedFrom, chunk.fromBlock),
            scannedTo: Math.max(cache.scannedTo, chunk.toBlock),
            deploymentBlock: head.deploymentBlock,
            events: merged.events,
            updatedAt: Date.now(),
            // Persisted so completeness downgrades honestly: dropped at
            // the storage cap or failed to decode = found-so-far, and
            // isComplete/coveragePercent already refuse "lifetime".
            droppedEvents: merged.droppedEvents,
            decodeFailures: (cache.decodeFailures ?? 0) + page.decodeFailures,
            marketplaceKey: key,
          };
          writeCache(cache, addresses);
          publish(cache, true, null);
          failures = 0;
          await sleep(250);
        } catch (cause) {
          failures += 1;
          const message = cause instanceof Error ? cause.message : String(cause);
          if (chunkBlocks > MIN_CHUNK_BLOCKS && failures <= 8) {
            // Range/rate-limit rejection: shrink and retry the same region.
            chunkBlocks = Math.max(MIN_CHUNK_BLOCKS, Math.floor(chunkBlocks / 4));
            await sleep(750 * failures);
            i -= 1;
            continue;
          }
          publish(cache, false, "Lifetime scan paused (free RPC limit): " + message);
          return;
        }
      }
      publish(cache, false, null);
    } catch (cause) {
      publish(cache, false, cause instanceof Error ? cause.message : "Lifetime scan unavailable.");
    }
  })().finally(() => {
    sharedScan = null;
  });
}

/**
 * Lifetime index state. Starts the shared background scan on first mount;
 * recent-window figures elsewhere paint first, this fills in.
 */
export function useLifetimeIndex(enabled = true): IndexState {
  const [state, setState] = useState<{ cache: IndexCache; scanning: boolean; error: string | null }>(
    () => current ?? { cache: emptyIndex(), scanning: false, error: null }
  );
  useEffect(() => {
    if (!enabled) return;
    const listener = (cache: IndexCache, scanning: boolean, error: string | null) =>
      setState({ cache, scanning, error });
    listeners.add(listener);
    // No synchronous cache publish: the keyed cache is read inside the
    // scan once the marketplace set is known, so an unkeyed or
    // other-marketplace cache never paints as current history.
    startScan();
    return () => {
      listeners.delete(listener);
    };
  }, [enabled]);
  return {
    cache: state.cache,
    stats: aggregateLifetime(state.cache.events),
    scanning: state.scanning,
    error: state.error,
    complete: isComplete(state.cache),
    coverage: coveragePercent(state.cache),
  };
}
