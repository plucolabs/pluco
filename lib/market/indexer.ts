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
import { readMarketActivityRange, readMarketHead } from "./activity";
import {
  aggregateLifetime,
  coveragePercent,
  emptyIndex,
  isComplete,
  mergeEvents,
  nextChunk,
  parseIndexCache,
  INITIAL_CHUNK_BLOCKS,
  MAX_CHUNKS_PER_SESSION,
  MIN_CHUNK_BLOCKS,
  INDEX_STORAGE_KEY,
  type IndexCache,
  type LifetimeStats,
} from "./indexer-core";

export * from "./indexer-core";

function readCache(): IndexCache {
  try {
    return parseIndexCache(window.localStorage.getItem(INDEX_STORAGE_KEY));
  } catch {
    return emptyIndex();
  }
}

function writeCache(cache: IndexCache) {
  try {
    window.localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(cache));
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
    let cache = readCache();
    publish(cache, true, null);
    let chunkBlocks = INITIAL_CHUNK_BLOCKS;
    let failures = 0;
    try {
      const head = await readMarketHead();
      cache = { ...cache, deploymentBlock: head.deploymentBlock };
      for (let i = 0; i < MAX_CHUNKS_PER_SESSION; i += 1) {
        const chunk = nextChunk(cache, head.latestBlock, chunkBlocks);
        if (!chunk) break;
        try {
          const page = await readMarketActivityRange(chunk.fromBlock, chunk.toBlock);
          cache = {
            version: 1,
            scannedFrom: cache.scannedTo < cache.scannedFrom ? chunk.fromBlock : Math.min(cache.scannedFrom, chunk.fromBlock),
            scannedTo: Math.max(cache.scannedTo, chunk.toBlock),
            deploymentBlock: head.deploymentBlock,
            events: mergeEvents(cache.events, page.events),
            updatedAt: Date.now(),
          };
          writeCache(cache);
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
    if (!current) publish(readCache(), false, null);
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
