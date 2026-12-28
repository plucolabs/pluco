"use client";

/**
 * Token logo, served from the site itself (public/tokens), with the chain's own logo as a
 * badge at the corner and a letter fallback when a token file is missing or fails to load.
 */

import { useState } from "react";
import { TOKEN_ICON_BY_ADDRESS, TOKEN_ICON_BY_SYMBOL } from "@/lib/tokens";

const LOGOS: Record<string, string> = { ...TOKEN_ICON_BY_SYMBOL, ...TOKEN_ICON_BY_ADDRESS };

/** Chain badge images, from each chain's own brand assets. */
const CHAIN_BADGE: Record<string, string> = { base: "/tokens/base.png" };

export function TokenIcon({
  symbol,
  address,
  size = 20,
  chain,
}: {
  symbol: string;
  address?: string;
  size?: number;
  chain?: keyof typeof CHAIN_BADGE;
}) {
  const key = ((address ?? symbol) || "").toLowerCase();
  const url = LOGOS[key] ?? LOGOS[symbol.toLowerCase()] ?? null;
  const [failed, setFailed] = useState(false);

  const mark = !url || failed ? (
    <span
      aria-hidden="true"
      className="grid place-items-center rounded-full border border-line bg-ink text-[10px] font-semibold uppercase text-paper"
      style={{ width: size, height: size }}
    >
      {symbol.slice(0, 1)}
    </span>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className="rounded-full"
      style={{ width: size, height: size }}
    />
  );

  const badge = chain ? CHAIN_BADGE[chain] : null;
  if (!badge) return mark;

  const badgeSize = Math.max(12, Math.round(size * 0.52));
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {mark}
      <span
        className="absolute overflow-hidden rounded-full border border-ink bg-ink"
        style={{ width: badgeSize, height: badgeSize, right: -2, bottom: -2 }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={badge} alt="" aria-hidden="true" style={{ width: badgeSize, height: badgeSize }} />
      </span>
    </span>
  );
}
