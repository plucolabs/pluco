"use client";

import { useState } from "react";
import { Check, ChevronDown, Layers, Minus, RotateCcw, Search, Shapes, ShoppingBag, SlidersHorizontal, Sparkles, Tag, X, type LucideIcon } from "lucide-react";
import { categoryIcon } from "@/components/ui/market-icons";
import { activeFilterCount, toggle, toggleTrait, TraitFacet } from "@/lib/market/filters";
import { compact, formatEth } from "@/lib/market/format";
import { FilterState, StatusFilter } from "@/lib/market/types";
import { cn } from "@/lib/cn";

type FacetOption = { key: string; label: string; count: number };

function Group({ title, icon: Icon, children, defaultOpen = true }: { title: string; icon?: LucideIcon; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-line py-4">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="focus-ring flex min-h-11 w-full items-center justify-between text-left">
        <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[.2em] text-mute">
          {Icon ? <Icon size={14} aria-hidden="true" /> : null}
          {title}
        </span>
        <ChevronDown size={14} aria-hidden="true" className={cn("text-faint transition", open ? "" : "-rotate-90")} />
      </button>
      {open ? <div className="mt-3 space-y-1">{children}</div> : null}
    </section>
  );
}

function CheckRow({ label, count, active, onChange, icon: Icon }: { label: string; count?: number; active: boolean; onChange: () => void; icon?: LucideIcon }) {
  return (
    <button
      type="button"
      onClick={onChange}
      aria-pressed={active}
      className={cn(
        "focus-ring flex min-h-11 w-full items-center gap-2.5 px-2 py-1.5 text-left text-[12.5px] transition",
        active ? "bg-paper/[.06] text-paper" : "text-body hover:bg-paper/[.03] hover:text-paper"
      )}
    >
      <span aria-hidden="true" className={cn("grid h-4 w-4 shrink-0 place-items-center border", active ? "border-paper bg-paper text-ink" : "border-line-strong")}>
        {active ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : null}
      </span>
      {Icon ? <Icon size={14} aria-hidden="true" className="shrink-0 text-faint" /> : null}
      <span title={label} className="min-w-0 truncate">{label}</span>
      {count !== undefined ? <span className="num ml-auto shrink-0 text-[11px] text-faint">{compact(count)}</span> : null}
    </button>
  );
}

const STATUS: { key: StatusFilter; label: string }[] = [
  { key: "buy-now", label: "Buy now" },
  { key: "all", label: "All items" },
];

export function FilterRail({
  filters,
  onChange,
  categories,
  collections,
  facets,
  floorByCollection,
}: {
  filters: FilterState;
  onChange: (next: FilterState) => void;
  categories: FacetOption[];
  collections: FacetOption[];
  facets: TraitFacet[];
  floorByCollection: Map<string, number | null>;
}) {
  const [minPrice, setMinPrice] = useState(filters.minPrice?.toString() ?? "");
  const [maxPrice, setMaxPrice] = useState(filters.maxPrice?.toString() ?? "");
  const [priceError, setPriceError] = useState("");
  // External clears (chips / Reset) must clear the inputs too, or a later
  // blur resurrects the old range. Adjust state during render when the
  // external value changes (React's derived-state pattern) instead of an
  // effect, so the inputs never paint the stale range.
  const [prevMinPrice, setPrevMinPrice] = useState(filters.minPrice);
  if (prevMinPrice !== filters.minPrice) {
    setPrevMinPrice(filters.minPrice);
    setMinPrice(filters.minPrice?.toString() ?? "");
  }
  const [prevMaxPrice, setPrevMaxPrice] = useState(filters.maxPrice);
  if (prevMaxPrice !== filters.maxPrice) {
    setPrevMaxPrice(filters.maxPrice);
    setMaxPrice(filters.maxPrice?.toString() ?? "");
  }
  const count = activeFilterCount(filters);

  function commitPrices() {
    const min = minPrice.trim() === "" ? null : Number(minPrice);
    const max = maxPrice.trim() === "" ? null : Number(maxPrice);
    if ((min !== null && (!Number.isFinite(min) || min < 0)) || (max !== null && (!Number.isFinite(max) || max < 0))) {
      setPriceError("Prices must be zero or more."); return;
    }
    if (min !== null && max !== null && min > max) {
      setPriceError("Minimum is above maximum."); return;
    }
    setPriceError("");
    onChange({ ...filters, minPrice: min, maxPrice: max });
  }

  return (
        <aside id="explore-filters" className="rounded-2xl border border-line bg-surface p-4 lg:sticky lg:top-[80px] lg:max-h-[calc(100dvh-96px)] lg:self-start lg:overflow-y-auto">
          <div className="flex items-center justify-between pb-2">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-paper"><SlidersHorizontal size={14} aria-hidden="true" />Filters</p>
        {count > 0 ? (
          <button
            type="button"
            onClick={() => onChange({ ...filters, status: "all", categories: [], collections: [], traits: {}, minPrice: null, maxPrice: null, query: "" })}
            className="focus-ring flex min-h-11 items-center gap-1.5 px-2 text-[11px] text-mute hover:text-paper"
          >
            <RotateCcw size={14} aria-hidden="true" /> Clear {count}
          </button>
        ) : null}
      </div>


      <Group title="Price (ETH)" icon={Tag}>
        <div className="flex items-center gap-2">
          <input
            inputMode="decimal"
            value={minPrice}
            onChange={(event) => setMinPrice(event.target.value)}
            onBlur={commitPrices}
            onKeyDown={(event) => { if (event.key === "Enter") commitPrices(); }}
            placeholder="Min"
            aria-label="Minimum price in ETH"
className="num h-11 w-full min-w-0 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper placeholder:text-faint focus:border-accent/60 focus:outline-none"
              />
              <Minus size={14} aria-hidden="true" className="shrink-0 text-faint" />
          <input
            inputMode="decimal"
            value={maxPrice}
            onChange={(event) => setMaxPrice(event.target.value)}
            onBlur={commitPrices}
            onKeyDown={(event) => { if (event.key === "Enter") commitPrices(); }}
            placeholder="Max"
            aria-label="Maximum price in ETH"
className="num h-11 w-full min-w-0 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper placeholder:text-faint focus:border-accent/60 focus:outline-none"
              />
            </div>
        {priceError ? <p role="alert" className="mt-2 text-[11px] text-gold">{priceError}</p> : null}
        {filters.minPrice !== null || filters.maxPrice !== null ? (
          <button
            type="button"
            onClick={() => { setMinPrice(""); setMaxPrice(""); onChange({ ...filters, minPrice: null, maxPrice: null }); }}
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-[11px] text-mute hover:text-paper"
          >
            <RotateCcw size={14} aria-hidden="true" /> Reset range
          </button>
        ) : null}
      </Group>

      <Group title="Category" icon={Shapes}>
        {categories.map((category) => (
          <CheckRow key={category.key} icon={categoryIcon(category.label)} label={category.label} count={category.count} active={filters.categories.includes(category.key)} onChange={() => onChange({ ...filters, categories: toggle(filters.categories, category.key) })} />
        ))}
      </Group>

      <Group title="Collections" icon={Layers} defaultOpen={false}>
        {collections.map((collection) => (
          <CheckRow
            key={collection.key}
            icon={Layers}
            label={collection.label}
            count={collection.count}
            active={filters.collections.includes(collection.key)}
            onChange={() => onChange({ ...filters, collections: toggle(filters.collections, collection.key) })}
          />
        ))}
      </Group>

      {facets.map((facet) => (
        <Group key={facet.type} title={facet.type} icon={Sparkles} defaultOpen={false}>
          {facet.values.map((value) => (
            <CheckRow
              key={value.value}
              label={value.value}
              count={value.count}
              active={(filters.traits[facet.type] ?? []).includes(value.value)}
              onChange={() => onChange(toggleTrait(filters, facet.type, value.value))}
            />
          ))}
        </Group>
      ))}

      {floorByCollection.size ? (
        <div className="pt-4">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.2em] text-mute"><Tag size={14} aria-hidden="true" />Lowest floors</p>
          <ul className="mt-2 space-y-1">
            {[...floorByCollection.entries()].sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity)).slice(0, 6).map(([key, floor]) => (
              <li key={key} className="flex items-center justify-between text-[12px] text-body">
                <span className="truncate pr-2">{key}</span>
                <span className="num shrink-0 text-paper">{floor === null ? "—" : formatEth(floor) + " ETH"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

export function ActiveChips({ filters, onChange }: { filters: FilterState; onChange: (next: FilterState) => void }) {
  const chips: { label: string; icon: LucideIcon; clear: () => void }[] = [];
  if (filters.status !== "all") chips.push({ label: STATUS.find((s) => s.key === filters.status)?.label ?? "", icon: ShoppingBag, clear: () => onChange({ ...filters, status: "all" }) });
  for (const category of filters.categories) chips.push({ label: category, icon: categoryIcon(category), clear: () => onChange({ ...filters, categories: toggle(filters.categories, category) }) });
  for (const collection of filters.collections) chips.push({ label: collection, icon: Layers, clear: () => onChange({ ...filters, collections: toggle(filters.collections, collection) }) });
  for (const [type, values] of Object.entries(filters.traits)) {
    for (const value of values) chips.push({ label: type + ": " + value, icon: Sparkles, clear: () => onChange(toggleTrait(filters, type, value)) });
  }
  if (filters.minPrice !== null) chips.push({ label: "Min " + filters.minPrice + " ETH", icon: Tag, clear: () => onChange({ ...filters, minPrice: null }) });
  if (filters.maxPrice !== null) chips.push({ label: "Max " + filters.maxPrice + " ETH", icon: Tag, clear: () => onChange({ ...filters, maxPrice: null }) });

  if (!chips.length) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip, index) => (
        <button
          key={chip.label + index}
          type="button"
          onClick={chip.clear}
          aria-label={"Remove filter " + chip.label}
          className="focus-ring flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11.5px] text-paper"
        >
          <chip.icon size={14} aria-hidden="true" className="text-faint" />
          <span className="min-w-0 truncate">{chip.label}</span>
          <X size={14} aria-hidden="true" className="text-faint" />
        </button>
      ))}
    </div>
  );
}
