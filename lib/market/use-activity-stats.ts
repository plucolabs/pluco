"use client";

import { useEffect, useState } from "react";
import { readMarketActivity } from "./activity";
import {
  activityStatsByCollection,
  EMPTY_ACTIVITY_STATS,
  type CollectionActivityStats,
} from "./collection-stats";

type ActivityStatsState = {
  loading: boolean;
  /** False when the activity read failed; stats then stay unknown, not zero. */
  available: boolean;
  byCollection: Map<string, CollectionActivityStats>;
};

let shared: Promise<Map<string, CollectionActivityStats>> | null = null;

function loadStats(): Promise<Map<string, CollectionActivityStats>> {
  if (!shared) {
    shared = readMarketActivity()
      .then((page) => activityStatsByCollection(page.events))
      .catch((error: unknown) => {
        shared = null;
        throw error;
      });
  }
  return shared;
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

export function statsFor(
  state: ActivityStatsState,
  collectionKey: string
): CollectionActivityStats | null {
  if (!state.available) return null;
  return state.byCollection.get(collectionKey.toLowerCase()) ?? EMPTY_ACTIVITY_STATS;
}
