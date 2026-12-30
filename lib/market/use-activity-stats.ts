"use client";

import { useEffect, useState } from "react";
import {
  activityStatsByCollection,
  type CollectionActivityStats,
} from "./collection-stats";

type ActivityStatsState = {
  loading: boolean;
  /** False when the activity read failed; stats then stay unknown, not zero. */
  available: boolean;
  byCollection: Map<string, CollectionActivityStats>;
};

const FRESH_MS = 60_000;
let shared: { at: number; promise: Promise<Map<string, CollectionActivityStats>> } | null = null;

function loadStats(): Promise<Map<string, CollectionActivityStats>> {
  // Expire the shared read so a later remount revalidates instead of
  // serving the first activity window of the session forever.
  if (!shared || Date.now() - shared.at >= FRESH_MS) {
    // Dynamic import: activity reads pull ethers, which browse
    // first-load should not carry; stats paint as unknown until then.
    const promise = import("./activity")
      .then(({ readMarketActivity }) => readMarketActivity())
      .then((page) => activityStatsByCollection(page.events))
      .catch((error: unknown) => {
        if (shared?.promise === promise) shared = null;
        throw error;
      });
    shared = { at: Date.now(), promise };
  }
  return shared.promise;
}

/** Recent-window sale stats per collection, shared across market surfaces. */
export function useActivityStats(): ActivityStatsState {
  const [state, setState] = useState<ActivityStatsState>({
    loading: true,
    available: false,
    byCollection: new Map(),
  });

  useEffect(() => {
    let live = true;
    loadStats()
      .then((byCollection) => {
        if (live) setState({ loading: false, available: true, byCollection });
      })
      .catch(() => {
        if (live) setState({ loading: false, available: false, byCollection: new Map() });
      });
    return () => {
      live = false;
    };
  }, []);

  return state;
}

/**
 * Stats for one collection, or null when unknown. A collection absent from
 * the activity read is unknown (no sale was read for it in the window), not
 * a measured zero, so callers render a dash rather than 0.
 */
export function statsFor(
  state: ActivityStatsState,
  collectionKey: string
): CollectionActivityStats | null {
  if (!state.available) return null;
  return state.byCollection.get(collectionKey.toLowerCase()) ?? null;
}
