"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ImageOff, LayoutGrid, Loader2, Plus, SearchX, TriangleAlert } from "lucide-react";
import { categoryIcon, EmptyState } from "@/components/ui/market-icons";
import { useCatalog } from "@/lib/market/use-catalog";
import { cn } from "@/lib/cn";
import { ItemCard } from "../market/item-card";

/** Home collection of currently indexed marketplace listings. */
export function HomeShowcase({
  eyebrow = "Discover",
  title = "Find something extraordinary.",
  body = "Explore artwork currently available to collect.",
}: {
  eyebrow?: string;
  title?: string;
  body?: string;
} = {}) {
  const { loading, catalog, error } = useCatalog();
  const [category, setCategory] = useState("All");
  const items = useMemo(() => (catalog?.items ?? []).filter((item) => item.priceEth !== null), [catalog]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    return [
      { key: "All", count: items.length },
      ...[...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([key, count]) => ({ key, count })),
    ];
  }, [items]);

  const visible = useMemo(
    () => (category === "All" ? items : items.filter((item) => item.category === category)).slice(0, 8),
    [items, category]
  );

  return (
    <section className="wrap py-10 text-center sm:py-14 lg:py-16">
      <div className="flex flex-col items-center">
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="mt-3 text-balance text-[26px] leading-[1.1] sm:text-[34px]">{title}</h2>
          <p className="mt-3 max-w-[480px] text-[13px] leading-6 text-mute">{body}</p>
        <Link href="/explore" className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-paper hover:underline">
          View all items <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>

      {loading ? (
        <div className="mt-8 flex min-h-[360px] items-center justify-center gap-3 py-10 text-[13px] text-faint">
          <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Loading artwork…
        </div>
      ) : error && items.length === 0 ? (
        <EmptyState icon={TriangleAlert} className="mt-8 py-8">
          <p className="mt-3 text-[13px] text-mute">The marketplace is temporarily unavailable. Please try again shortly.</p>
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState icon={ImageOff} className="mt-8 py-10">
          <h3 className="mt-4 text-[19px]">The next piece could be yours.</h3>
          <p className="mt-2 max-w-[420px] text-[13px] leading-6 text-mute">Explore collections or create something to share with the community.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link href="/collections" className="btn-secondary"><LayoutGrid size={14} aria-hidden="true" />Browse collections</Link>
            <Link href="/mint" className="btn"><Plus size={14} aria-hidden="true" />Create a piece</Link>
          </div>
        </EmptyState>
      ) : (
        <>
          <div className="mt-7 flex flex-wrap justify-center gap-2">
            {categories.map((option) => {
              const CategoryIcon = categoryIcon(option.key);
              return (
              <button
                key={option.key}
                type="button"
                onClick={() => setCategory(option.key)}
                aria-pressed={category === option.key}
                className={cn(
                  "focus-ring flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-medium transition",
                  category === option.key
                    ? "border-accent bg-accent text-ink"
                    : "border-line bg-surface text-body hover:border-line-strong hover:text-paper"
                )}
              >
                <CategoryIcon size={14} aria-hidden="true" />
                {option.key}
                <span className="num text-[11px] opacity-70">{option.count}</span>
              </button>
              );
            })}
          </div>
          <div className="mt-7">
            {visible.length === 0 ? (
              <EmptyState icon={SearchX} className="py-8">
                <p className="mt-3 text-[13px] text-mute">No artwork in this category right now.</p>
              </EmptyState>
            ) : (
              <div className="grid grid-cols-2 gap-3 text-left sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
                {visible.map((item) => <ItemCard key={item.id} item={item} />)}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
