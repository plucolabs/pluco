/** Pure helpers for the trade interface (amount entry, balance %, USD, ETA). */

/** Keep only a plain decimal: digits, one dot, capped fraction length. */
export function sanitizeAmountInput(value: string, decimals: number): string {
  let cleaned = value.replace(/[^0-9.]/g, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
  }
  if (cleaned.startsWith(".")) cleaned = "0" + cleaned;
  const [whole, fraction] = cleaned.split(".");
  const wholeTrimmed = whole.replace(/^0+(?=\d)/, "");
  if (fraction === undefined) return wholeTrimmed;
  const cap = Math.max(0, Math.min(36, decimals));
  return wholeTrimmed + "." + fraction.slice(0, cap);
}

/** Parse a sanitized decimal string to raw units; null when unusable. */
export function amountToRaw(amount: string, decimals: number): bigint | null {
  const cleaned = sanitizeAmountInput(amount, decimals);
  if (!cleaned || cleaned === "0" || cleaned === "0.") return null;
  const [whole, fraction = ""] = cleaned.split(".");
  try {
    const raw = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
    return raw > 0n ? raw : null;
  } catch {
    return null;
  }
}

export function amountExceedsBalance(amount: string, decimals: number, balanceRaw: bigint | null): boolean {
  if (balanceRaw === null) return false;
  const raw = amountToRaw(amount, decimals);
  return raw !== null && raw > balanceRaw;
}

/** Exact percentage of a raw balance as a decimal string (no float math). */
export function percentOfBalance(balanceRaw: bigint, percent: number, decimals: number): string {
  const raw = (balanceRaw * BigInt(percent)) / 100n;
  if (raw === 0n) return "0";
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const fraction = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}

/**
 * Max spendable after reserving `reserveRaw` for gas/network fee paid
 * from the same balance (native-token and BTC swaps). Full-balance
 * Max with no reserve always fails at signing. "0" when the reserve
 * eats the balance.
 */
export function maxSpendableAmount(balanceRaw: bigint, reserveRaw: bigint, decimals: number): string {
  if (balanceRaw <= reserveRaw) return "0";
  return percentOfBalance(balanceRaw - reserveRaw, 100, decimals);
}

/** First usable positive USD price from candidates (live feed, token list, quote). */
export function tokenUsdPrice(candidates: Array<number | string | undefined | null>): number | null {
  for (const candidate of candidates) {
    const n = typeof candidate === "string" ? Number(candidate) : candidate;
    if (typeof n === "number" && Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function usdForAmount(amount: number, price: number | null): number | null {
  if (price === null || !Number.isFinite(amount) || amount <= 0) return null;
  const value = amount * price;
  return Number.isFinite(value) ? value : null;
}

/** LI.FI executionDuration (seconds) as a short honest estimate. */
export function formatExecutionDuration(seconds: number | undefined | null): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return "~" + Math.max(1, Math.round(seconds)) + " sec";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return "~" + minutes + " min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return "~" + hours + "h" + (rest ? " " + rest + "m" : "");
}
