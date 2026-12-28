"use client";

import { Heart } from "lucide-react";
import { useWatchlist } from "@/lib/watchlist";
import { cn } from "@/lib/cn";

/**
 * Heart toggle for the local watchlist (lib/watchlist.ts).
 *
 * `overlay` is the compact dark circle painted over card artwork; its
 * 36px box carries the shared .touch-target expansion to a 44px tap
 * area. `inline` is the labelled pill used beside an item's title.
 * Clicking never navigates: the handler stops the event so the button
 * is safe inside or above a card link.
 */
export function WatchButton({
  id,
  name,
  variant = "overlay",
  className,
}: {
  id: string;
  /** Item name, used in the accessible label. */
  name?: string;
  variant?: "overlay" | "inline";
  className?: string;
}) {
  const { isWatched, toggle } = useWatchlist();
  const watched = isWatched(id);
  const label = watched
    ? "Remove " + (name ?? "item") + " from watchlist"
    : "Watch " + (name ?? "item");

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={watched}
      title={label}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        toggle(id);
      }}
      className={cn(
        "focus-ring inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border backdrop-blur transition",
        variant === "overlay"
          ? "touch-target h-9 w-9 text-[12px]"
          : "min-h-11 px-4 text-[12px] font-medium",
        watched
          ? "border-paper bg-paper text-ink"
          : variant === "overlay"
            ? "border-white/25 bg-black/60 text-white hover:border-white/50"
            : "border-line-strong bg-surface text-paper hover:border-paper/40",
        className
      )}
    >
      <Heart
        size={16}
        aria-hidden="true"
        fill={watched ? "currentColor" : "none"}
      />
      {variant === "inline" ? <span>{watched ? "Watching" : "Watch"}</span> : null}
    </button>
  );
}
