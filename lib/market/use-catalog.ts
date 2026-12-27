"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Catalog, loadCatalog } from "./catalog";
import { explainRpcError, withTimeout } from "@/lib/rpc";

type CatalogState = {
  loading: boolean;
  catalog: Catalog | null;
  error: string | null;
  /** Re-read the catalog (e.g. from a retry button after an error). */
  reload: () => void;
};

const STORAGE_KEY = "pluco:catalog:v1";
const FRESH_MS = 60_000;

type Cached = { at: number; limit: number; catalog: Catalog };

/**
 * One shared catalog read for the whole page session. Every surface (hero,
 * trending, categories, notable, showcase, explore…) used to fire its own
 * full registry+listings scan, multiplying RPC load and rate-limit stalls.
 * Now they share one in-flight promise, fresh for a minute, and the last
 * good catalog is kept in localStorage so repeat visits render instantly
 * while a fresh read revalidates in the background (stale-while-revalidate).
 */
let shared: { limit: number; promise: Promise<Catalog> } | null = null;
let memory: Cached | null = null;

function readStored(limit: number): Cached | null {
  if (memory && memory.limit >= limit) return memory;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cached;
    if (!parsed || typeof parsed.at !== "number" || !parsed.catalog || parsed.limit < limit) return null;
    memory = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function store(cached: Cached) {
  memory = cached;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
  } catch {
    // Storage full/blocked: in-memory cache still applies.
  }
}

function fetchCatalog(limit: number, force = false): Promise<Catalog> {
  if (!force && shared && shared.limit >= limit) return shared.promise;
  const promise = withTimeout(loadCatalog(limit), 30_000, "Reading Base timed out. Retry in a moment.").then(
    (catalog) => {
      if (!catalog.error) store({ at: Date.now(), limit, catalog });
      return catalog;
    },
    (error: unknown) => {
      if (shared?.promise === promise) shared = null;
      throw error;
    }
  );
  shared = { limit, promise };
  return promise;
}

const noopSubscribe = () => () => {};

export function useCatalog(limit = 220): CatalogState {
  const [fetched, setFetched] = useState<Omit<CatalogState, "reload">>({ loading: true, catalog: null, error: null });
  const [nonce, setNonce] = useState(0);
  // Last good catalog from localStorage/memory, painted immediately on the
  // client (server snapshot is null, so hydration stays consistent).
  const snapshot = useSyncExternalStore(
    noopSubscribe,
    () => readStored(limit)?.catalog ?? null,
    () => null
  );

  const reload = useCallback(() => {
    setFetched((current) => ({ ...current, loading: current.catalog ? false : true, error: null }));
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    let live = true;
    const cached = readStored(limit);
    if (cached && Date.now() - cached.at < FRESH_MS && nonce === 0) return;
    fetchCatalog(limit, nonce > 0)
      .then((catalog) => {
        if (live) setFetched({ loading: false, catalog, error: catalog.error });
      })
      .catch((err: unknown) => {
        if (!live) return;
        // Keep showing the stale catalog if we have one; surface the error
        // only when there is nothing to show.
        setFetched((current) =>
          current.catalog || readStored(limit)
            ? { ...current, loading: false }
            : { loading: false, catalog: null, error: explainRpcError(err) }
        );
      });
    return () => {
      live = false;
    };
  }, [limit, nonce]);

  const catalog = fetched.catalog ?? snapshot;
  return {
    loading: catalog ? false : fetched.loading,
    catalog,
    error: catalog && fetched.catalog !== catalog ? null : fetched.error,
    reload,
  };
}
