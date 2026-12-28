"use client";

import { ArrowUpDown, Search, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import { SortKey } from "@/lib/market/types";
import { cn } from "@/lib/cn";

export const SORT_LABELS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "Recently listed" },
  { key: "price-asc", label: "Price: low to high" },
  { key: "price-desc", label: "Price: high to low" },
  { key: "rarity", label: "Rarity rank" },
  { key: "token-asc", label: "Token ID" },
];

export function Toolbar({
  query,
  onQuery,
  sort,
  onSort,
  resultCount,
  totalCount,
  onToggleFilters,
  filtersOpen,
}: {
  query: string;
  onQuery: (value: string) => void;
  sort: SortKey;
  onSort: (value: SortKey) => void;
  resultCount: number;
  totalCount: number;
  onToggleFilters: () => void;
  filtersOpen: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 pb-3">
      <button
        type="button"
        onClick={onToggleFilters}
        aria-expanded={filtersOpen} aria-controls="explore-filters"
        className="focus-ring flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 py-2.5 text-[12px] font-medium text-paper lg:hidden"
      >
        <SlidersHorizontal size={14} aria-hidden="true" /> Filters
      </button>

      <label className="relative flex min-w-[180px] flex-1 items-center">
        <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-4 text-faint" />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Search by name, collection, or token"
          aria-label="Search the marketplace"
          className="h-11 w-full rounded-full border border-line bg-surface pl-10 pr-11 text-[13px] text-paper outline-none transition placeholder:text-faint focus:border-accent/60"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onQuery("")}
            className="touch-target focus-ring absolute right-2 grid h-8 w-8 place-items-center rounded-full text-faint transition hover:text-paper"
          >
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </label>

      <p className="num hidden text-[12px] text-faint sm:block">
        {resultCount.toLocaleString("en-US")} of {totalCount.toLocaleString("en-US")}
      </p>

      <label className="flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4">
        <ArrowUpDown size={14} aria-hidden="true" className="shrink-0 text-faint" />
        <span className="text-[11px] uppercase tracking-[.12em] text-faint">Sort</span>
        <select
          value={sort}
          onChange={(event) => onSort(event.target.value as SortKey)}
          aria-label="Sort items"
          className="bg-transparent text-[12.5px] font-medium text-paper focus:outline-none"
        >
          {SORT_LABELS.map((option) => (
            <option key={option.key} value={option.key} className="bg-ink text-paper">
              {option.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { key: T; label: string; count?: number; icon?: LucideIcon }[]; value: T; onChange: (next: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="scrollbar-hide inline-flex max-w-full flex-nowrap gap-1 overflow-x-auto rounded-full border border-line bg-surface p-1">
      {options.map((option) => {
        const OptionIcon = option.icon;
        return (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          onClick={() => onChange(option.key)}
          className={cn(
            "focus-ring inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[12.5px] font-medium transition",
            value === option.key ? "bg-accent text-ink" : "text-mute hover:text-paper"
          )}
        >
          {OptionIcon ? <OptionIcon size={14} aria-hidden="true" /> : null}
          {option.label}
          {option.count !== undefined ? <span className="num ml-1.5 opacity-70">{option.count}</span> : null}
        </button>
        );
      })}
    </div>
  );
}
