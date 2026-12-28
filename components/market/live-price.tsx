"use client";

import { useEffect, useRef, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import {
  formatChange24h,
  formatTokenPrice,
  priceAgeLabel,
  type TokenPrice,
  type TokenPricesState,
} from "@/lib/token-prices";

/**
 * A live USD price that briefly flashes green/red when the value
 * ticks up/down between polls, so movement is visible at a glance.
 */
export function LivePrice({ price, className = "" }: { price: TokenPrice | undefined; className?: string }) {
  const value = price?.priceUsd;
  const previous = useRef<number | undefined>(undefined);
  const [direction, setDirection] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    if (value === undefined) return;
    const before = previous.current;
    previous.current = value;
    if (before === undefined || before === value) return;
    setDirection(value > before ? "up" : "down");
    const timer = window.setTimeout(() => setDirection(null), 900);
    return () => window.clearTimeout(timer);
  }, [value]);

  const tone = direction === "up"
    ? "text-emerald-400"
    : direction === "down"
      ? "text-red-400"
      : "";
  return (
    <span className={`num transition-colors duration-700 ${tone} ${className}`}>
      {formatTokenPrice(value)}
    </span>
  );
}

/** Colored 24h change with trend icon; "—" when no source reported it. */
export function Change24h({ price }: { price: TokenPrice | undefined }) {
  const change = price?.change24h;
  if (change === null || change === undefined) return <span className="num">—</span>;
  const up = change > 0;
  const flat = change === 0;
  return (
    <span className={`num inline-flex items-center gap-0.5 ${flat ? "text-mute" : up ? "text-emerald-400" : "text-red-400"}`}>
      {up ? <TrendingUp size={14} aria-hidden="true" /> : <TrendingDown size={14} aria-hidden="true" />}
      {formatChange24h(change)}
    </span>
  );
}

/**
 * "Live · updated 4s ago" pulse indicator. When the feed is stale it
 * says so with the age of the last known prices instead of claiming
 * to be live. It owns a 5s tick (paused while hidden) so callers never
 * re-render a whole page every second just for this label; `now` may
 * still be passed by legacy callers. No role="status": the age text
 * changes constantly and must not spam screen readers.
 */
export function LiveIndicator({ feed, now }: { feed: TokenPricesState; now?: number }) {
  const [ownNow, setOwnNow] = useState(0);
  useEffect(() => {
    if (now !== undefined) return;
    const tick = () => { if (document.visibilityState === "visible") setOwnNow(Date.now()); };
    tick();
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [now]);
  const age = priceAgeLabel(feed.updatedAt, now ?? (ownNow || feed.updatedAt));
  if (feed.loading && !age) {
    return <span className="inline-flex items-center gap-1.5 text-[10px] text-mute">Loading live prices…</span>;
  }
  if (!age) {
    return <span className="inline-flex items-center gap-1.5 text-[10px] text-gold">Live prices unavailable right now</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] text-mute">
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${feed.stale ? "bg-gold" : "live-indicator bg-emerald-400"}`}
      />
      {feed.stale ? `Last known prices · updated ${age} · reconnecting` : `Live · updated ${age}`}
    </span>
  );
}
