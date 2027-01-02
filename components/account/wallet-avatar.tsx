"use client";

/**
 * Account avatar: a randomly generated 5x5 mosaic, unique per
 * account/wallet, generated once and permanent (seed persisted per
 * address); only an uploaded profile photo replaces it. It FILLS the circle edge
 * to edge — the grid spans the full diameter and the round clip
 * cuts the corners, so there is never a square tile floating
 * inside a circle. No letters. Decorative: the account is named
 * beside it (or by the owning button's aria-label).
 */

import { useSyncExternalStore } from "react";
import {
  MOSAIC_EVENT,
  ensureMosaicSeed,
  fallbackMosaicSeed,
  getAvatarPhoto,
  mosaicCells,
} from "@/lib/wallet/mosaic";

function useMosaicSeed(address: string): { seed: string; photo: string | null } {
  const snapshot = useSyncExternalStore(
    (onChange) => {
      const onEvent = (event: Event) => {
        const detail = (event as CustomEvent<{ address: string }>).detail;
        if (detail && detail.address === address.trim().toLowerCase()) onChange();
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key && event.key.endsWith(address.trim().toLowerCase())) onChange();
      };
      window.addEventListener(MOSAIC_EVENT, onEvent);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(MOSAIC_EVENT, onEvent);
        window.removeEventListener("storage", onStorage);
      };
    },
    () => (ensureMosaicSeed(address) ?? fallbackMosaicSeed(address)) + "|" + (getAvatarPhoto(address) ?? ""),
    () => fallbackMosaicSeed(address) + "|",
  );
  const [seed, photo] = snapshot.split("|");
  return { seed, photo: photo || null };
}

export function WalletAvatar({ address, size = 36 }: { address: string; size?: number }) {
  const { seed, photo } = useMosaicSeed(address);
  const cells = mosaicCells(seed);

  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-full border border-line-strong bg-ink"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="" className="absolute inset-0 size-full object-cover" />
      ) : (
      <span
        className="absolute inset-0 grid"
        style={{ gridTemplateColumns: "repeat(5, 1fr)", gridTemplateRows: "repeat(5, 1fr)" }}
      >
        {cells.map((shade, i) => (
          <span key={i} style={{ background: shade }} />
        ))}
      </span>
      )}
    </span>
  );
}

/**
 * Account chip: full-fill mosaic avatar + short address in one pill.
 * Used wherever the active account/wallet needs naming at a glance
 * (navbar, drawer, wallet rows). Presentational; wrap in a button
 * or link when it should act.
 */
export function AccountChip({
  address,
  label,
  size = 28,
  className = "",
}: {
  address: string;
  label?: string;
  size?: number;
  className?: string;
}) {
  const short = address.length > 12 ? address.slice(0, 6) + "…" + address.slice(-4) : address;
  return (
    <span
      className={"inline-flex min-w-0 items-center gap-2 rounded-full border border-line bg-ink py-1 pl-1 pr-3 " + className}
      title={address}
    >
      <WalletAvatar address={address} size={size} />
      <span className="min-w-0 truncate text-[12px] font-medium text-paper">
        {label ? label + " · " : ""}
        <span className="font-mono text-[11px] text-mute">{short}</span>
      </span>
    </span>
  );
}
