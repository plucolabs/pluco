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
  size = 32,
  chain,
  logoUrl,
  unverified = false,
}: {
  symbol: string;
  address?: string;
  size?: number;
  chain?: keyof typeof CHAIN_BADGE;
  /** Official logoURI from the verified token list, for discovered tokens. */
  logoUrl?: string;
  /**
   * Not explicitly verified: never show a remote logo (a scam token
   * copies the real logo first) — monogram plus a warning badge.
   * A curated address still resolves to its official self-hosted icon.
   */
  unverified?: boolean;
}) {
  // Address is identity: a different contract reusing a symbol must not
  // inherit the official logo. Symbol lookup only without an address.
  const curatedUrl = address ? LOGOS[address.toLowerCase()] : undefined;
  const url = unverified
    ? curatedUrl ?? null
    : address
      ? curatedUrl ?? (logoUrl && logoUrl.startsWith("https://") ? logoUrl : null)
      : LOGOS[symbol.toLowerCase()] ?? (logoUrl && logoUrl.startsWith("https://") ? logoUrl : null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl !== null && failedUrl === url;

  const mark = !url || failed ? (
    <span
      aria-hidden="true"
      className="grid place-items-center rounded-full border border-line bg-ink text-[10px] font-semibold uppercase text-paper"
      style={{ width: size, height: size }}
    >
      {/[a-zA-Z0-9]/.test(symbol.slice(0, 1)) ? symbol.slice(0, 1) : "?"}
    </span>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      onError={() => setFailedUrl(url)}
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  );

  const badge = chain ? CHAIN_BADGE[chain] : null;
  if (!badge && !unverified) return mark;
  const warnSize = Math.max(11, Math.round(size * 0.36));
  const warnBadge = unverified ? (
    <span
      aria-hidden="true"
      title="Unverified token"
      className="absolute grid place-items-center rounded-full border border-ink bg-amber-400 font-bold text-ink"
      style={{ width: warnSize, height: warnSize, right: -2, top: -2, fontSize: Math.max(8, warnSize - 4), lineHeight: 1 }}
    >
      !
    </span>
  ) : null;
  if (!badge) {
    return (
      <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
        {mark}
        {warnBadge}
      </span>
    );
  }

  // Tiny corner badge only — never covering the token logo itself.
  const badgeSize = Math.max(9, Math.round(size * 0.28));
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {mark}
      {warnBadge}
      <span
        className="absolute overflow-hidden rounded-full border border-ink bg-ink"
        style={{ width: badgeSize, height: badgeSize, right: 0, bottom: 0 }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={badge} alt="" aria-hidden="true" className="object-cover" style={{ width: badgeSize, height: badgeSize }} />
      </span>
    </span>
  );
}
