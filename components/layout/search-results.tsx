"use client";

/**
 * Navbar search results: curated Base tokens (official icons, linking
 * their data pages) and catalog collections ranked by match, then real
 * indexed volume. The catalog is only read once the visitor types at
 * least two characters, so plain page views pay no extra RPC load.
 */

import { useEffect } from "react";
import Link from "next/link";
import { ArrowRightLeft, CircleUser, Hash, LayoutGrid, TriangleAlert } from "lucide-react";
import { CURATED_TOKENS, tokenPagePath } from "@/lib/tokens";
import { duplicateNameKeys, isRegisteredCollection, rankCollections, rankTokens, searchPatternRoutes } from "@/lib/search-core";
import { useCatalog } from "@/lib/market/use-catalog";
import { formatEth, shortAddress } from "@/lib/market/format";
import { TokenIcon } from "@/components/ui/token-icon";

export function SearchResults({
  query,
  onNavigate,
  variant = "dropdown",
  id = "search-results",
  activeIndex = -1,
  onActiveChange,
  onOptionsChange,
}: {
  query: string;
  onNavigate: () => void;
  variant?: "dropdown" | "inline";
  /** Listbox id the combobox input points at via aria-controls. */
  id?: string;
  /** Keyboard-highlighted option index across tokens then collections. */
  activeIndex?: number;
  /** Pointer hover moves the same highlight the keyboard drives. */
  onActiveChange?: (index: number) => void;
  /** Reports the rendered option count so the combobox can clamp its
   *  active index when results shrink under it. */
  onOptionsChange?: (count: number) => void;
}) {
  const q = query.trim();
  const { catalog, loading, error, reload } = useCatalog(220, q.length >= 2);

  const tokens = q.length >= 2 ? rankTokens(q, CURATED_TOKENS) : [];
  const collections = q.length >= 2 ? rankCollections(q, catalog?.collections ?? []) : [];
  const duplicates = duplicateNameKeys(catalog?.collections ?? []);
  // Pasted contract address / "<contract>:<tokenId>" routes directly,
  // even before (or without) a catalog read.
  const patternRoutes = q.length >= 2 ? searchPatternRoutes(q) ?? [] : [];
  const catalogFailed = Boolean(error) && !catalog;
  const optionCount = patternRoutes.length + tokens.length + collections.length;
  useEffect(() => { onOptionsChange?.(optionCount); }, [optionCount, onOptionsChange]);
  if (q.length < 2) return null;
  if (!tokens.length && !collections.length && !patternRoutes.length && !loading) {
    return (
      <div id={id} role="listbox" aria-label="Search results" aria-busy={loading || undefined} className={variant === "dropdown" ? "absolute inset-x-0 top-[calc(100%+8px)] z-[100] border border-line bg-ink p-4 shadow-[0_24px_60px_rgba(0,0,0,.5)]" : "mb-3 border border-line bg-surface p-4"}>
        {catalogFailed ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 text-[12.5px] leading-6 text-mute">
            <span className="flex min-w-0 flex-1 items-start gap-2"><TriangleAlert size={14} aria-hidden="true" className="mt-1 shrink-0" />Collections could not be read right now, so collection search is unavailable — this is not an empty result. {error}</span>
            <button type="button" onClick={reload} className="btn-secondary shrink-0 px-3 text-[12px]">Retry</button>
          </p>
        ) : (
          <p className="text-[12.5px] leading-6 text-mute">
            No token or collection matches “{q}”. Press Enter to search items.
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      id={id}
      role="listbox"
      aria-label="Search results"
      aria-busy={loading || undefined}
      className={
        variant === "dropdown"
          ? "absolute inset-x-0 top-[calc(100%+8px)] z-[100] min-w-0 w-full max-w-[calc(100vw-24px)] max-h-[70dvh] overflow-y-auto border border-line bg-ink p-2 shadow-[0_24px_60px_rgba(0,0,0,.5)]"
          : "mb-3 max-h-[50dvh] overflow-y-auto border border-line bg-surface p-2"
      }
    >
      {patternRoutes.length ? (
        <ul role="group" aria-label="Direct link">
          {patternRoutes.map((route, index) => (
            <li key={route.kind + route.href} role="none">
              <Link
                id={id + "-option-" + index}
                role="option"
                aria-selected={activeIndex === index}
                tabIndex={-1}
                href={route.href}
                onClick={onNavigate}
                onMouseEnter={() => onActiveChange?.(index)}
                className={"focus-ring flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-paper/[.05] " + (activeIndex === index ? "bg-paper/[.08]" : "")}
              >
                {route.kind === "profile" ? <CircleUser size={16} aria-hidden="true" className="shrink-0 text-mute" /> : route.kind === "item" ? <Hash size={16} aria-hidden="true" className="shrink-0 text-mute" /> : <LayoutGrid size={16} aria-hidden="true" className="shrink-0 text-mute" />}
                <span className="min-w-0 break-all text-[12.5px] font-medium text-paper">{route.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {catalogFailed ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 px-3 py-2 text-[12px] leading-5 text-mute">
          <span className="flex min-w-0 flex-1 items-start gap-2"><TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />Collections could not be read right now, so collection results may be missing. {error}</span>
          <button type="button" onClick={reload} className="btn-secondary shrink-0 px-3 text-[12px]">Retry</button>
        </p>
      ) : null}
      {tokens.length ? (
        <>
          <p aria-hidden="true" className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-[10px] uppercase tracking-[.16em] text-faint">
            <ArrowRightLeft size={14} aria-hidden="true" /> Tokens
          </p>
          <ul role="group" aria-label="Tokens">
            {tokens.map((token, index) => (
              <li key={token.address} role="none">
                <Link
                  id={id + "-option-" + (patternRoutes.length + index)}
                  role="option"
                  aria-selected={activeIndex === patternRoutes.length + index}
                  tabIndex={-1}
                  href={tokenPagePath(token)}
                  onClick={onNavigate}
                  onMouseEnter={() => onActiveChange?.(patternRoutes.length + index)}
                  className={"focus-ring flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-paper/[.05] " + (activeIndex === patternRoutes.length + index ? "bg-paper/[.08]" : "")}
                >
                  <TokenIcon symbol={token.symbol} address={token.address} size={32} chain="base" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-paper">{token.symbol}</span>
                    <span className="block break-words text-[11.5px] text-faint">{token.name}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {collections.length || loading ? (
        <>
          <p aria-hidden="true" className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-[10px] uppercase tracking-[.16em] text-faint">
            <LayoutGrid size={14} aria-hidden="true" /> Collections
          </p>
          {loading && !collections.length ? (
            <p role="status" className="px-3 py-2 text-[12.5px] text-mute">Reading collections…</p>
          ) : (
            <ul role="group" aria-label="Collections">
              {collections.map((collection, index) => (
                <li key={collection.key} role="none">
                  <Link
                    id={id + "-option-" + (patternRoutes.length + tokens.length + index)}
                    role="option"
                    aria-selected={activeIndex === patternRoutes.length + tokens.length + index}
                    tabIndex={-1}
                    href={"/collections/" + collection.address + "/"}
                    onClick={onNavigate}
                    onMouseEnter={() => onActiveChange?.(patternRoutes.length + tokens.length + index)}
                    className={"focus-ring flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-paper/[.05] " + (activeIndex === patternRoutes.length + tokens.length + index ? "bg-paper/[.08]" : "")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[13.5px] font-medium text-paper">
                        {collection.name}
                        {duplicates.has(collection.key.toLowerCase()) ? <span className="ml-2 inline-flex items-center gap-1 border border-line-strong px-1.5 py-0.5 align-middle text-[9.5px] uppercase tracking-[.1em] text-gold"><TriangleAlert size={11} aria-hidden="true" />Duplicate name</span> : null}
                      </span>
                      <span className="num block truncate font-mono text-[11px] text-faint">
                        {collection.address ? shortAddress(collection.address) : ""}
                        {isRegisteredCollection(collection)
                          ? " · Registered" + (collection.artist ? " by " + shortAddress(collection.artist) : "")
                          : " · Unregistered contract"}
                      </span>
                      <span className="num block truncate text-[11.5px] text-faint">
                        {collection.floorEth !== null ? "Floor " + formatEth(collection.floorEth) + " ETH" : "No recent floor"}
                        {collection.volumeEth != null ? " · Volume " + formatEth(collection.volumeEth) + " ETH" : ""}
                        {" · " + collection.listedCount + " listed"}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}
