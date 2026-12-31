"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Catalog } from "./catalog";
import { loadChainConfig } from "@/lib/chain-config";
import { explainRpcError, withTimeout } from "@/lib/rpc-errors";

type CatalogState = {
  loading: boolean;
  catalog: Catalog | null;
  error: string | null;
  /** Unix ms the shown catalog was read; null when nothing is shown. */
  catalogAt: number | null;
  /** True when the shown catalog is older than the freshness window. */
  stale: boolean;
  /** Age of the shown catalog in seconds; null when unknown/not shown. */
  catalogAgeSeconds: number | null;
  /** Re-read the catalog (e.g. from a retry button after an error). */
  reload: () => void;
};

const STORAGE_KEY = "pluco:catalog:v2";
const FRESH_MS = 60_000;
/** Stored catalogs older than this are dropped, never painted. */
const MAX_STORED_AGE_MS = 30 * 60_000;

type Cached = { at: number; limit: number; identity: string; catalog: Catalog };

/**
 * Identity of the chain configuration the catalog was read against. A
 * catalog cached under a different marketplace/registry/originals set (or
 * chain) must never be shown for the current configuration.
 */
let identityPromise: Promise<string> | null = null;
function configIdentity(): Promise<string> {
  if (!identityPromise) {
    identityPromise = loadChainConfig()
      .then((config) =>
        [config.chainId, config.marketplace, config.legacyMarketplace ?? "", config.unifiedMarketplace ?? "", config.registry, config.originals]
          .join(":")
          .toLowerCase()
      )
      .catch(() => {
        identityPromise = null;
        return "unknown";
      });
  }
  return identityPromise;
}

/**
 * One shared catalog read for the whole page session. Every surface (hero,
 * trending, categories, notable, showcase, explore…) used to fire its own
 * full registry+listings scan, multiplying RPC load and rate-limit stalls.
 * Now they share one in-flight promise, fresh for a minute, and the last
 * good catalog is kept in localStorage so repeat visits render instantly
 * while a fresh read revalidates in the background (stale-while-revalidate).
 */
let shared: { limit: number; at: number; generation: number; promise: Promise<Catalog> } | null = null;
let memory: Cached | null = null;
/** Bumped by every forced reload so an older in-flight read cannot win. */
let generation = 0;
let lastRaw: string | null = null;
let lastParsed: Cached | null = null;

function usable(cached: Cached | null, limit: number): Cached | null {
  if (!cached || typeof cached.at !== "number" || !cached.catalog || cached.limit < limit) return null;
  if (Date.now() - cached.at > MAX_STORED_AGE_MS) return null;
  return cached;
}

function readStored(limit: number, identity?: string): Cached | null {
  if (memory && (!identity || memory.identity === identity)) {
    const hit = usable(memory, limit);
    if (hit) return hit;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    if (raw === lastRaw && lastParsed) {
      if (identity && lastParsed.identity !== identity) return null;
      return usable(lastParsed, limit);
    }
    const parsed = JSON.parse(raw) as Cached;
    lastRaw = raw;
    lastParsed = parsed;
    if (!parsed || typeof parsed.identity !== "string") return null;
    if (identity && parsed.identity !== identity) return null;
    const hit = usable(parsed, limit);
    if (!hit) return null;
    memory = hit;
    return hit;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}

function store(cached: Cached) {
  memory = cached;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
  } catch {
    // Storage full/blocked: in-memory cache still applies.
  }
  notify();
}

async function fetchCatalog(limit: number, force = false): Promise<Catalog> {
  // A settled shared promise is only reused inside the freshness window;
  // after that a non-force remount revalidates instead of serving the
  // first read of the session forever.
  if (!force && shared && shared.limit >= limit && Date.now() - shared.at < FRESH_MS) {
    return shared.promise;
  }
  const gen = force ? ++generation : generation;
  const identity = await configIdentity();
  // A force reload may have started while the identity resolved.
  if (!force && shared && shared.limit >= limit && Date.now() - shared.at < FRESH_MS) {
    return shared.promise;
  }
  // Dynamic import: the catalog reader pulls ethers + onchain reads.
  // Browse first-load paints from the stored catalog / loading state
  // without that chunk; it loads when a read is actually needed.
  const promise = withTimeout(
    import("./catalog").then(({ loadCatalog }) => loadCatalog(limit)),
    30_000,
    "Reading Base timed out. Retry in a moment."
  ).then(
    (catalog) => {
      // Generation guard: a superseded read never overwrites fresher state.
      if (gen === generation && !catalog.error) store({ at: Date.now(), limit, identity, catalog });
      if (shared?.promise === promise && gen !== generation) shared = null;
      return catalog;
    },
    (error: unknown) => {
      if (shared?.promise === promise) shared = null;
      throw error;
    }
  );
  shared = { limit, at: Date.now(), generation: gen, promise };
  return promise;
}

/** Force the next catalog read to revalidate (e.g. after a listing write). */
export function invalidateCatalog(): void {
  generation += 1;
  shared = null;
  memory = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: in-memory invalidation still applies.
  }
  notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useCatalog(limit = 220, enabled = true): CatalogState {
  const [fetched, setFetched] = useState<Omit<CatalogState, "reload" | "catalogAt" | "stale" | "catalogAgeSeconds"> & { at: number | null }>({ loading: true, catalog: null, error: null, at: null });
  const [nonce, setNonce] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const sync = window.setTimeout(() => setNow(Date.now()), 0);
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 15_000);
    return () => {
      window.clearTimeout(sync);
      window.clearInterval(timer);
    };
  }, []);
  // Last good catalog from localStorage/memory, painted immediately on the
  // client (server snapshot is null, so hydration stays consistent).
  const snapshot = useSyncExternalStore(
    subscribe,
    () => readStored(limit),
    () => null
  );

  const reload = useCallback(() => {
    setFetched((current) => ({ ...current, loading: current.catalog ? false : true, error: null }));
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void configIdentity().then((identity) => {
      if (!live) return;
      const stored = readStored(limit);
      if (stored && stored.identity !== identity) {
        invalidateCatalog();
        setNonce((value) => value + 1);
      }
    });
    const cached = readStored(limit);
    if (cached && Date.now() - cached.at < FRESH_MS && nonce === 0) return;
    // Stale-while-revalidate: a stored catalog already painted, so the
    // revalidation (and its ethers chunk) waits for idle instead of
    // competing with first paint. Forced reloads and cold loads (no
    // stored catalog) read immediately.
    if (cached && nonce === 0) {
      let cancelled = false;
      let ran = false;
      const run = () => {
        if (cancelled || ran || !live) return;
        ran = true;
        void startFetch();
      };
      let idleId: number | null = null;
      const timer = window.setTimeout(run, 2_500);
      if ("requestIdleCallback" in window) {
        idleId = window.requestIdleCallback(run, { timeout: 2_500 });
      }
      return () => {
        cancelled = true;
        live = false;
        window.clearTimeout(timer);
        if (idleId !== null && "cancelIdleCallback" in window) window.cancelIdleCallback(idleId);
      };
    }
    void startFetch();
    return () => {
      live = false;
    };
    function startFetch() {
      return fetchCatalog(limit, nonce > 0)
      .then((catalog) => {
        if (live) setFetched({ loading: false, catalog, error: catalog.error, at: Date.now() });
      })
      .catch((err: unknown) => {
        if (!live) return;
        // Keep showing the stale catalog if we have one; surface the error
        // only when there is nothing to show.
        setFetched((current) =>
          current.catalog || readStored(limit)
            ? { ...current, loading: false, error: explainRpcError(err) }
            : { loading: false, catalog: null, error: explainRpcError(err), at: null }
        );
      });
    }
  }, [limit, nonce, enabled]);

  const catalog = fetched.catalog ?? snapshot?.catalog ?? null;
  const catalogAt = fetched.catalog ? fetched.at : snapshot?.at ?? null;
  return {
    loading: enabled && !catalog ? fetched.loading : false,
    catalog,
    // A failed revalidation over a stale catalog is disclosed, not hidden.
    error: fetched.error,
    catalogAt,
    stale: catalogAt !== null && now > 0 && now - catalogAt >= FRESH_MS,
    catalogAgeSeconds: catalogAt !== null && now > 0 ? Math.max(0, Math.round((now - catalogAt) / 1000)) : null,
    reload,
  };
}
