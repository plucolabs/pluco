"use client";

/**
 * Official chain mark (self-hosted SVG in public/chains, sourced from
 * the LI.FI chain list which republishes each chain's own brand mark).
 * Used wherever a chain is shown: portfolio, trading pair and badges.
 * Decorative: the chain is always named in adjacent text (or the owning
 * control's label), so the mark does not repeat it to assistive tech.
 */

import { CHAIN_LOGOS, type ChainKey } from "@/lib/chains";
import { asset } from "@/lib/asset";

export function ChainIcon({
  chain,
  size = 16,
  className = "",
}: {
  chain: ChainKey;
  size?: number;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={asset(CHAIN_LOGOS[chain])}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={"shrink-0 rounded-full object-cover " + className}
      style={{ width: size, height: size }}
    />
  );
}
