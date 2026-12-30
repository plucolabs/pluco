"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Local watchlist: item ids ("<collection>:<tokenId>") the visitor has
 * hearted, kept in localStorage only — no account, no server copy.
 * Components stay in sync three ways: a custom event for same-tab
 * toggles, the storage event for other tabs, and a shared snapshot so
 * every card and the detail page render the same list.
 */

export const WATCHLIST_STORAGE_KEY = "pluco:watchlist:v1";
export const WATCHLIST_EVENT = "pluco:watchlist";

/** Bounds so a corrupt or hand-edited stored value stays harmless. */
const MAX_WATCHED = 1000;
const MAX_ID_LENGTH = 256;

/**
 * Parse a stored watchlist (the raw localStorage string, or an already
 * decoded value) into a clean id list: strings only, trimmed, deduped
 * in first-seen order. Anything unusable parses to an empty list.
 */
export function parseWatchlist(raw: unknown): string[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!id || id.length > MAX_ID_LENGTH || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_WATCHED) break;
  }
  return ids;
}

/** Add id when absent, remove it when present. Never mutates `list`. */
export function toggleWatch(list: readonly string[], id: string): string[] {
  const clean = typeof id === "string" ? id.trim() : "";
  if (!clean) return [...list];
  return list.includes(clean) ? list.filter((entry) => entry !== clean) : [...list, clean];
}

/** Watchlist id for a whole collection: "collection:<address>". */
export function collectionWatchId(address: string): string {
  return "collection:" + address.trim().toLowerCase();
}

export function isCollectionWatchId(id: string): boolean {
  return /^collection:0x[a-fA-F0-9]{40}$/.test(id.trim());
}

export function collectionAddressFromWatchId(id: string): string | null {
  return isCollectionWatchId(id) ? id.trim().slice("collection:".length).toLowerCase() : null;
}

export function isWatched(list: readonly string[], id: string): boolean {
  const clean = typeof id === "string" ? id.trim() : "";
  return clean !== "" && list.includes(clean);
}

const EMPTY: string[] = [];

/**
 * Snapshot cache keyed by the raw stored string, so useSyncExternalStore
 * gets a stable identity between renders while the value is unchanged.
 * `memoryFallback` covers browsers where localStorage writes throw
 * (private mode, blocked storage): the watchlist then lives for the
 * session instead of silently doing nothing.
 */
let cachedRaw: string | null | undefined;
let cachedIds: string[] = EMPTY;
let memoryFallback: string[] | null = null;

function readIds(): string[] {
  if (memoryFallback) return memoryFallback;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return cachedIds;
  cachedRaw = raw;
  cachedIds = parseWatchlist(raw);
  return cachedIds;
}

const listeners = new Set<() => void>();
let windowListenersInstalled = false;

function notify() {
  for (const listener of listeners) listener();
}

function installWindowListeners() {
  if (windowListenersInstalled || typeof window === "undefined") return;
  windowListenersInstalled = true;
  // Same-tab toggles (storage events do not fire in the writing tab).
  window.addEventListener(WATCHLIST_EVENT, notify);
  // Other tabs: adopt whatever they stored, dropping any session-only
  // fallback so the persisted list wins.
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== WATCHLIST_STORAGE_KEY) return;
    memoryFallback = null;
    cachedRaw = undefined;
    notify();
  });
}

const subscribe = (listener: () => void) => {
  installWindowListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Toggle one id in the persisted watchlist and sync every component. */
export function toggleWatched(id: string): void {
  if (typeof window === "undefined") return;
  const next = toggleWatch(readIds(), id);
  try {
    window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(next));
    memoryFallback = null;
    cachedRaw = undefined;
  } catch {
    memoryFallback = next;
  }
  window.dispatchEvent(new CustomEvent(WATCHLIST_EVENT));
}

/**
 * Whether anything is watched right now (persisted list or the
 * session-only fallback). Lets the navbar gate the alerts chunk on
 * watchlist presence without subscribing the whole header.
 */
export function watchlistHasItems(): boolean {
  if (typeof window === "undefined") return false;
  return readIds().length > 0;
}

export type WatchlistState = {
  /** Watched item ids, in the order they were added. */
  ids: string[];
  toggle: (id: string) => void;
  isWatched: (id: string) => boolean;
};

export function useWatchlist(): WatchlistState {
  const ids = useSyncExternalStore(subscribe, readIds, () => EMPTY);
  const toggle = useCallback((id: string) => toggleWatched(id), []);
  const check = useCallback((id: string) => isWatched(ids, id), [ids]);
  return { ids, toggle, isWatched: check };
}
