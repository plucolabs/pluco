"use client";

/**
 * Account avatar: a 5x5 mosaic derived from the wallet address that
 * FILLS the circle edge to edge — the grid spans the full diameter
 * and the round clip cuts the corners, so there is never a square
 * tile floating inside a circle. Decorative: the account is named
 * beside it (or by the owning button's aria-label).
 */

export function WalletAvatar({ address, size = 36 }: { address: string; size?: number }) {
  const seed = address.replace(/^0x/i, "") || "0";
  const letter = (seed[0] ?? "0").toUpperCase();
  // Deterministic mosaic from the whole address, mirrored left-right
  // like classic identicons so it reads as one mark, not noise.
  const cells = Array.from({ length: 25 }, (_, i) => {
    const row = Math.floor(i / 5);
    const col = i % 5;
    const mirroredCol = col > 2 ? 4 - col : col;
    const char = seed[(row * 3 + mirroredCol) % seed.length] ?? "0";
    return parseInt(char, 16) % 2 === 0;
  });

  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-full border border-line-strong bg-ink"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute inset-0 grid"
        style={{ gridTemplateColumns: "repeat(5, 1fr)", gridTemplateRows: "repeat(5, 1fr)" }}
      >
        {cells.map((on, i) => (
          <span key={i} style={{ background: on ? "#f5f5f3" : "#171717" }} />
        ))}
      </span>
      <span
        className="absolute inset-0 grid place-items-center font-bold leading-none text-ink"
        style={{
          fontSize: Math.max(9, Math.round(size * 0.34)),
          textShadow: "0 0 3px #f5f5f3, 0 0 3px #f5f5f3, 0 0 6px #f5f5f3",
        }}
      >
        {letter}
      </span>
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
