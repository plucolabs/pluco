/**
 * Send/receive helpers: ENS recipient resolution, payment-request URIs
 * for QR codes (EIP-681 for EVM, BIP21 for Bitcoin), USD amount
 * conversion and max-amount maths. Pure helpers are unit-tested; ENS
 * resolution reads through the public Ethereum RPC provider and fails
 * honestly (no address is ever guessed from a name).
 */

import { getChainProvider } from "../rpc.ts";

/** True when the input looks like an ENS name rather than an address. */
export function isEnsName(value: string): boolean {
  const name = value.trim().toLowerCase();
  if (!name || name.startsWith("0x")) return false;
  // label(.label)+ with a plausible TLD; ENS names live under .eth but
  // DNS-imported names resolve too, so any dotted name is attempted.
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(name) &&
    name.length <= 255;
}

/**
 * Resolve an ENS name to its address via Ethereum mainnet (ENS lives
 * there regardless of which chain the send targets — the same address
 * receives on every EVM chain). Returns null when the name has no
 * address record; throws only on RPC failure so the UI can say so.
 */
export async function resolveEnsName(name: string): Promise<string | null> {
  const clean = name.trim().toLowerCase();
  if (!isEnsName(clean)) throw new Error("That is not a valid ENS name.");
  const provider = getChainProvider(1);
  const address = await provider.resolveName(clean);
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  if (address.toLowerCase() === "0x0000000000000000000000000000000000000000") return null;
  return address;
}

/**
 * EIP-681 payment URI for a native-asset receive request. Amount is in
 * whole native units (decimal string); omitted when not provided.
 * ERC-20 transfer URIs use the /transfer form with the raw amount.
 */
export function eip681Uri(options: {
  chainId: number;
  address: string;
  /** Whole-unit decimal amount for the native asset, e.g. "0.1". */
  amount?: string;
  /** ERC-20 contract; when set, amount is raw smallest units. */
  tokenAddress?: string;
  rawAmount?: string;
}): string {
  const { chainId, address, amount, tokenAddress, rawAmount } = options;
  if (tokenAddress) {
    const params = new URLSearchParams({ address });
    if (rawAmount && /^\d+$/.test(rawAmount) && BigInt(rawAmount) > 0n) {
      params.set("uint256", rawAmount);
    }
    return "ethereum:" + tokenAddress + "@" + chainId + "/transfer?" + params.toString();
  }
  let uri = "ethereum:" + address + "@" + chainId;
  if (amount && /^\d+(\.\d+)?$/.test(amount.trim()) && Number(amount) > 0) {
    // EIP-681 value is in wei; accept scientific notation for exactness.
    uri += "?value=" + decimalToWeiScientific(amount.trim());
  }
  return uri;
}

/** "0.1" -> "1e17" (wei, EIP-681 scientific form), exact string maths. */
export function decimalToWeiScientific(amount: string): string {
  const [whole, frac = ""] = amount.split(".");
  const digits = (whole + frac.padEnd(18, "0").slice(0, 18)).replace(/^0+(?=\d)/, "");
  const trimmed = digits.replace(/0+$/, "");
  if (!trimmed) return "0";
  const exponent = digits.length - trimmed.length;
  return exponent > 0 ? trimmed + "e" + exponent : trimmed;
}

/** BIP21 payment URI for a Bitcoin receive request. */
export function bip21Uri(address: string, amountBtc?: string): string {
  let uri = "bitcoin:" + address;
  if (amountBtc && /^\d+(\.\d{1,8})?$/.test(amountBtc.trim()) && Number(amountBtc) > 0) {
    uri += "?amount=" + amountBtc.trim();
  }
  return uri;
}

/**
 * Convert a USD amount to a token amount string at a known price.
 * Returns null when there is no usable price — the USD toggle is only
 * offered for priced assets, and a missing price never becomes a guess.
 * Truncates (never rounds up) to the token's decimals so a USD-max
 * cannot exceed the balance it was derived from.
 */
export function usdToTokenAmount(usd: string, priceUsd: number | null | undefined, decimals: number): string | null {
  const value = Number(usd);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (!priceUsd || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const units = value / priceUsd;
  if (!Number.isFinite(units) || units <= 0) return null;
  // Truncate at 8dp normally (USD entry needs no more); only go finer
  // when the amount would otherwise vanish (very high token price).
  for (let precision = Math.min(decimals, 8); precision <= Math.min(decimals, 18); precision += 2) {
    const factor = 10 ** precision;
    const truncated = Math.floor(units * factor) / factor;
    if (truncated > 0) {
      return Number(truncated.toPrecision(12)).toFixed(precision).replace(/\.?0+$/, "");
    }
    if (precision === Math.min(decimals, 18)) break;
  }
  return null;
}

/** USD value label for a token amount, or null when unpriced/invalid. */
export function tokenAmountUsd(amount: string, priceUsd: number | null | undefined): number | null {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return null;
  if (!priceUsd || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const usd = value * priceUsd;
  return Number.isFinite(usd) ? usd : null;
}

/**
 * Max sendable amount string from a raw balance. For native assets the
 * caller passes the gas reserve to subtract; the result never goes
 * negative and is exact (string maths via bigint).
 */
export function maxAmountString(rawBalance: bigint, decimals: number, reserveRaw = 0n): string {
  const available = rawBalance > reserveRaw ? rawBalance - reserveRaw : 0n;
  if (available <= 0n) return "0";
  const digits = available.toString().padStart(decimals + 1, "0");
  if (decimals === 0) return digits;
  const whole = digits.slice(0, -decimals);
  const frac = digits.slice(-decimals).replace(/0+$/, "");
  return frac ? whole + "." + frac : whole;
}
