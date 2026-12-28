/** Small, dependency-free formatters shared by every market surface. */

export function formatEth(value: number | null | undefined, maxDigits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs < 0.0001) return (value < 0 ? "-" : "") + "<0.0001";
  const digits = abs >= 1000 ? 0 : Math.min(maxDigits, abs >= 1 ? 4 : 5);
  return Number(value.toFixed(digits)).toLocaleString("en-US", { maximumFractionDigits: digits });
}

/**
 * Exact ETH amount from wei, for decision points (mint price, withdraw
 * amount, fee split) where the rounded display format must never hide
 * dust: full precision, only trailing zeros trimmed. Accepts bigint wei.
 */
export function formatEthExact(wei: bigint | null | undefined): string {
  if (wei === null || wei === undefined) return "—";
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / 1_000_000_000_000_000_000n;
  const frac = (abs % 1_000_000_000_000_000_000n).toString().padStart(18, "0").replace(/0+$/, "");
  return (negative ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

/**
 * Dust-aware display: a non-zero amount below display precision reads
 * "<0.0001" (never "0"), and large amounts keep grouping. Exact values
 * belong in formatEthExact at decision points.
 */
export function formatEthDust(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value !== 0 && Math.abs(value) < 0.0001) return (value < 0 ? "-<" : "<") + "0.0001";
  return formatEth(value);
}

/** True when the user rejected/cancelled in the wallet (EIP-1193 4001,
 *  ethers ACTION_REJECTED, or a nested provider error saying so). */
export function isWalletRejection(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (record.code === 4001 || record.code === "ACTION_REJECTED") return true;
    const message = typeof record.message === "string" ? record.message : "";
    if (/user (rejected|denied|cancelled|canceled)|rejected the request|request rejected|action_rejected/i.test(message)) return true;
    current = (record.info as Record<string, unknown> | undefined)?.error ?? record.cause ?? record.error;
  }
  return false;
}

/** Wallet error copy: rejection is a cancellation, never a failure. */
export function walletErrorMessage(error: unknown, fallback: string, rejected = "Request rejected in the wallet. Nothing was sent."): string {
  if (isWalletRejection(error)) return rejected;
  return error instanceof Error && error.message ? error.message : fallback;
}

export type FormatUsdValueOptions = {
  /** Compact notation ("$1.2M") for market-cap style figures. */
  compact?: boolean;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
};

/**
 * The one USD formatter for every surface (wallet totals, token prices,
 * market caps, ETH-price labels). en-US is pinned so grouping/decimals do
 * not change with the visitor's locale. Returns null for missing/invalid
 * input so callers render a dash or nothing, never an invented figure.
 * A non-zero amount below one cent reads "<$0.01", never "$0.00".
 * Defaults: whole dollars at $1,000+, cents below; pass fraction-digit
 * options where exact cents matter at any magnitude.
 */
export function formatUsdValue(
  value: number | null | undefined,
  options: FormatUsdValueOptions = {}
): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value !== 0 && Math.abs(value) < 0.01) {
    return (value < 0 ? "-<" : "<") + "$0.01";
  }
  const digits = Math.abs(value) >= 1000 ? 0 : 2;
  const maximumFractionDigits = options.maximumFractionDigits ?? (options.compact ? 2 : digits);
  const minimumFractionDigits = options.minimumFractionDigits ?? (options.compact ? 0 : maximumFractionDigits);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    ...(options.compact ? { notation: "compact" as const } : {}),
    minimumFractionDigits: Math.min(minimumFractionDigits, maximumFractionDigits),
    maximumFractionDigits,
  }).format(value);
}

export function ethLabel(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : formatEth(value) + " ETH";
}

export function compact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 1000) return String(value);
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export function shortAddress(address: string | null | undefined): string {
  if (!address) return "—";
  if (address.length < 12) return address;
  return address.slice(0, 6) + "…" + address.slice(-4);
}

export function timeAgo(seconds: number | null): string {
  if (seconds === null) return "—";
  const delta = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
  if (delta < 5) return "just now";
  if (delta < 60) return delta + "s ago";
  if (delta < 3600) return Math.floor(delta / 60) + "m ago";
  if (delta < 86400) return Math.floor(delta / 3600) + "h ago";
  if (delta < 2592000) return Math.floor(delta / 86400) + "d ago";
  const months = Math.floor(delta / 2592000);
  return months >= 12 ? Math.floor(months / 12) + "y ago" : months + "mo ago";
}

export function percent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return (value > 0 ? "+" : "") + value.toFixed(digits) + "%";
}

/** Total price of a sweep, so a buyer sees the number before confirming. */
export function sweepTotal(prices: number[]): number {
  return prices.reduce((sum, price) => sum + price, 0);
}

/** Listed share label that never rounds a real share to 0% or 100%. */
export function listedPercentLabel(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value <= 0) return "0%";
  if (value >= 100) return "100%";
  if (value < 1) return "<1%";
  if (value > 99) return ">99%";
  return value.toFixed(1).replace(/\.0$/, "") + "%";
}

/** Network / rate-limit failures: retrying as N individual calls would
 *  only deepen the limit, so callers get nulls (unknown) instead. */
export function isTransientRpcError(error: unknown): boolean {
  const record = error as { code?: unknown; message?: unknown } | null;
  const text = [record?.code, record?.message, error instanceof Error ? error.message : ""]
    .filter((v) => typeof v === "string" || typeof v === "number").join(" ");
  return /429|rate.?limit|too many|request limit|-32011|network|failed to fetch|timeout|timed out|could not coalesce|missing response|server_error|bad_data/i.test(text);
}

/** Map with bounded concurrency, preserving order. */
export async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index], index);
    }
  }));
  return out;
}
