/**
 * Multi-chain balance reads for the account wallet.
 *
 * ONE EVM address is the same on every supported EVM chain, so the
 * portfolio reads each chain's native balance and the curated, verified
 * tokens on that chain through that chain's own read provider
 * (lib/rpc.ts getChainProvider) and Multicall3 (per-chain address).
 * A failed read is reported as unknown (null) for that row — never zero.
 * Native token identity is per chain (Celo's native CELO is an ERC-20).
 *
 * Bitcoin is the same wallet's Bitcoin address: its balance comes from
 * the public mempool.space address endpoint (sats), read-only and keyless.
 */

import { Contract, Interface } from "ethers";
import { getChainProvider } from "../rpc.ts";
import {
  BITCOIN_EXPLORER,
  chainTokens,
  evmChainById,
  nativeTokenAddressFor,
  type CuratedChainToken,
  type EvmChain,
} from "../chains.ts";

const ERC20_BALANCE_ABI = new Interface(["function balanceOf(address owner) view returns (uint256)"]);

const MULTICALL_ABI = new Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);

export type TokenHolding = {
  token: CuratedChainToken;
  /** Raw smallest-unit balance, or null when the read failed (unknown). */
  raw: bigint | null;
};

export type ChainHoldings = {
  chain: EvmChain;
  /** Native gas-token balance in wei, or null when the read failed. */
  native: bigint | null;
  tokens: TokenHolding[];
  error: string | null;
};

/** Read one ERC-20 balance on one chain (single call). */
export async function readChainTokenBalance(chainId: number, tokenAddress: string, owner: string): Promise<bigint> {
  const provider = getChainProvider(chainId);
  const data = ERC20_BALANCE_ABI.encodeFunctionData("balanceOf", [owner]);
  const raw = await provider.call({ to: tokenAddress, data });
  const [value] = ERC20_BALANCE_ABI.decodeFunctionResult("balanceOf", raw);
  return BigInt(value as bigint);
}

/**
 * Batched balances for every curated ERC-20 on one chain in a single
 * Multicall3 call (the chain's own Multicall3 address). Each position
 * returns null when that call failed or reverted.
 */
export async function readChainTokenBalances(
  chainId: number,
  tokens: readonly CuratedChainToken[],
  owner: string,
): Promise<(bigint | null)[]> {
  if (!tokens.length) return [];
  const chain = evmChainById(chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(chainId) + ").");
  const provider = getChainProvider(chainId);
  const calls = tokens.map((token) => ({
    target: token.address,
    allowFailure: true,
    callData: ERC20_BALANCE_ABI.encodeFunctionData("balanceOf", [owner]),
  }));
  const multicall = new Contract(chain.multicallAddress, MULTICALL_ABI, provider);
  let rows: [boolean, string][];
  try {
    rows = (await multicall.aggregate3(calls)) as [boolean, string][];
  } catch {
    // Multicall itself unreachable (some public RPCs reject large eth_calls
    // under load): fall back to individual balanceOf reads, sequentially,
    // so token rows still resolve instead of all reading unknown.
    const singles: (bigint | null)[] = [];
    for (const token of tokens) {
      singles.push(await readChainTokenBalance(chainId, token.address, owner).catch(() => null));
    }
    if (singles.every((value) => value === null)) throw new Error("Token balances unreadable on " + chain.name + ".");
    return singles;
  }
  return rows.map((row) => {
    if (!row[0] || row[1] === "0x") return null;
    try {
      const [value] = ERC20_BALANCE_ABI.decodeFunctionResult("balanceOf", row[1]);
      return BigInt(value as bigint);
    } catch {
      return null;
    }
  });
}

/** Portfolio holdings for one EVM chain. Throws only on an unsupported chain. */
export async function readChainHoldings(owner: string, chainId: number): Promise<ChainHoldings> {
  const chain = evmChainById(chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(chainId) + ").");
  const curated = chainTokens(chainId);
  // Native token identity is per chain: zero address on almost every chain,
  // an ERC-20 address on Celo. The gas balance is always provider.getBalance.
  const nativeAddress = nativeTokenAddressFor(chainId).toLowerCase();
  const nativeToken = curated.find((token) => token.address.toLowerCase() === nativeAddress);
  const erc20s = curated.filter((token) => token.address.toLowerCase() !== nativeAddress);
  const provider = getChainProvider(chainId);
  // One retry per part after a short pause: under the wallet page's
  // 23-chain burst, public RPCs transiently time out / rate-limit, and a
  // single attempt left whole chains reading unknown. Native and token
  // reads retry (and fail) independently so labels stay honest.
  const retryOnce = async <T,>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return read();
    }
  };
  const [nativeResult, tokenResult] = await Promise.allSettled([
    retryOnce(() => provider.getBalance(owner)),
    retryOnce(() => readChainTokenBalances(chainId, erc20s, owner)),
  ]);
  const native = nativeResult.status === "fulfilled" ? BigInt(nativeResult.value) : null;
  const balances = tokenResult.status === "fulfilled" ? tokenResult.value : erc20s.map(() => null);
  const tokens: TokenHolding[] = [];
  if (nativeToken) tokens.push({ token: nativeToken, raw: native });
  erc20s.forEach((token, index) => tokens.push({ token, raw: balances[index] ?? null }));
  const nativeFailed = nativeResult.status === "rejected";
  const tokenFailed = tokenResult.status === "rejected";
  const error = nativeFailed && tokenFailed
    ? chain.name + " native and token balances could not be read right now."
    : nativeFailed
      ? chain.name + " native balance could not be read right now."
      : tokenFailed
        ? chain.name + " token balances could not be read right now."
        : null;
  return { chain, native, tokens, error };
}

export type BitcoinAddressStats = {
  /** Confirmed balance in satoshis (funded minus spent). */
  balanceSats: bigint;
  fundedSats: bigint;
  spentSats: bigint;
  txCount: number;
  /** Net unconfirmed (mempool) sats: can be negative for an outgoing tx.
   *  Null when the source did not report mempool stats (unknown). */
  pendingSats: bigint | null;
  pendingTxCount: number | null;
  /** Confirmed + pending when pending is known, else the confirmed balance. */
  totalBalanceSats: bigint;
};

export function parseMempoolAddressStats(json: unknown): BitcoinAddressStats {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  const stats = record?.chain_stats && typeof record.chain_stats === "object"
    ? (record.chain_stats as Record<string, unknown>)
    : null;
  if (!stats) throw new Error("Unexpected Bitcoin address response.");
  const num = (value: unknown): bigint => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      throw new Error("Unexpected Bitcoin address response.");
    }
    return BigInt(value);
  };
  const funded = num(stats.funded_txo_sum);
  const spent = num(stats.spent_txo_sum);
  const txCount = num(stats.tx_count);
  const balanceSats = funded >= spent ? funded - spent : 0n;
  const mempool = record?.mempool_stats && typeof record.mempool_stats === "object"
    ? (record.mempool_stats as Record<string, unknown>)
    : null;
  let pendingSats: bigint | null = null;
  let pendingTxCount: number | null = null;
  if (mempool) {
    try {
      pendingSats = num(mempool.funded_txo_sum) - num(mempool.spent_txo_sum);
      pendingTxCount = Number(num(mempool.tx_count));
    } catch {
      pendingSats = null;
      pendingTxCount = null;
    }
  }
  return {
    fundedSats: funded,
    spentSats: spent,
    balanceSats,
    txCount: Number(txCount),
    pendingSats,
    pendingTxCount,
    totalBalanceSats: pendingSats === null ? balanceSats : balanceSats + pendingSats,
  };
}

/**
 * Bitcoin balance sources, in order. mempool.space is primary; Blockstream's
 * Esplora API returns the identical address-stats shape and is the fallback
 * when the primary is unreachable or aborts (observed on iOS Safari, where a
 * single fetch under the wallet page's many simultaneous RPC reads surfaced
 * as a raw "Fetch is aborted" and never resolved). Each attempt gets its own
 * manual timeout — AbortSignal.timeout is not relied on — and the caller
 * only ever sees a plain-language error, never a raw abort.
 */
export const BITCOIN_BALANCE_SOURCES = [BITCOIN_EXPLORER, "https://blockstream.info"] as const;

async function fetchBitcoinStats(base: string, address: string, signal?: AbortSignal): Promise<BitcoinAddressStats> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  try {
    const response = await fetch(base + "/api/address/" + encodeURIComponent(address), {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error("Bitcoin balance service responded " + response.status + ".");
    }
    return parseMempoolAddressStats(await response.json());
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}

/** Read a Bitcoin address balance, retrying across public Esplora sources. */
export async function readBitcoinBalance(address: string, signal?: AbortSignal): Promise<BitcoinAddressStats> {
  if (!/^(bc1[a-zA-HJ-NP-Z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address)) {
    throw new Error("That is not a valid Bitcoin address.");
  }
  let lastError: unknown = null;
  for (const base of [...BITCOIN_BALANCE_SOURCES, BITCOIN_EXPLORER]) {
    if (signal?.aborted) break;
    try {
      return await fetchBitcoinStats(base, address, signal);
    } catch (cause) {
      lastError = cause;
    }
  }
  void lastError;
  throw new Error("Could not read the Bitcoin balance right now. Tap Refresh to try again.");
}

/** Format satoshis as an exact BTC decimal string (no float rounding). */
export function formatBtc(sats: bigint): string {
  const negative = sats < 0n;
  const digits = (negative ? -sats : sats).toString().padStart(9, "0");
  const whole = digits.slice(0, -8).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = digits.slice(-8).replace(/0+$/, "");
  return (negative ? "-" : "") + whole + (frac ? "." + frac : "");
}

/**
 * Map with bounded concurrency. The wallet reads 23 chains; firing every
 * chain (native + multicall + network detection, each with fallback
 * duplicates) at once saturates public RPCs and browser connections, and
 * whole chains timed out. A small pool resolves every chain reliably
 * while still updating the UI progressively.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}
