/**
 * Multi-chain balance reads for the account wallet.
 *
 * ONE EVM address is the same on every supported EVM chain, so the
 * portfolio reads each chain's native balance and the curated, verified
 * tokens on that chain through that chain's own read provider
 * (lib/rpc.ts getChainProvider). A failed read is reported as unknown
 * (null) for that row — never shown as zero.
 *
 * Bitcoin is a separate wallet address: its balance comes from the
 * public mempool.space address endpoint (sats), read-only and keyless.
 */

import { Contract, Interface } from "ethers";
import { getChainProvider } from "../rpc.ts";
import {
  BITCOIN_EXPLORER,
  chainTokens,
  evmChainById,
  type CuratedChainToken,
  type EvmChain,
} from "../chains.ts";

const ERC20_BALANCE_ABI = new Interface(["function balanceOf(address owner) view returns (uint256)"]);

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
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
 * Multicall3 call. Each position returns null when that call failed or
 * reverted.
 */
export async function readChainTokenBalances(
  chainId: number,
  tokens: readonly CuratedChainToken[],
  owner: string,
): Promise<(bigint | null)[]> {
  if (!tokens.length) return [];
  const provider = getChainProvider(chainId);
  const calls = tokens.map((token) => ({
    target: token.address,
    allowFailure: true,
    callData: ERC20_BALANCE_ABI.encodeFunctionData("balanceOf", [owner]),
  }));
  const multicall = new Contract(MULTICALL3, MULTICALL_ABI, provider);
  const rows = (await multicall.aggregate3(calls)) as [boolean, string][];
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
  const nativeToken = curated.find((token) => token.address === "0x0000000000000000000000000000000000000000");
  const erc20s = curated.filter((token) => token.address !== "0x0000000000000000000000000000000000000000");
  const provider = getChainProvider(chainId);
  const [nativeResult, tokenResult] = await Promise.allSettled([
    provider.getBalance(owner),
    readChainTokenBalances(chainId, erc20s, owner),
  ]);
  const native = nativeResult.status === "fulfilled" ? BigInt(nativeResult.value) : null;
  const balances = tokenResult.status === "fulfilled" ? tokenResult.value : erc20s.map(() => null);
  const tokens: TokenHolding[] = [];
  if (nativeToken) tokens.push({ token: nativeToken, raw: native });
  erc20s.forEach((token, index) => tokens.push({ token, raw: balances[index] ?? null }));
  const failed = nativeResult.status === "rejected" || tokenResult.status === "rejected";
  return {
    chain,
    native,
    tokens,
    error: failed ? "Some " + chain.name + " balances could not be read right now." : null,
  };
}

export type BitcoinAddressStats = {
  /** Confirmed balance in satoshis (funded minus spent). */
  balanceSats: bigint;
  fundedSats: bigint;
  spentSats: bigint;
  txCount: number;
};

/**
 * Parse a mempool.space /api/address/<address> response: confirmed
 * chain_stats only, never the mempool delta (unconfirmed). Throws on a
 * malformed payload so the caller reports "unknown".
 */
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
  return {
    fundedSats: funded,
    spentSats: spent,
    balanceSats: funded >= spent ? funded - spent : 0n,
    txCount: Number(txCount),
  };
}

/** Read a Bitcoin address balance from the public mempool.space API. */
export async function readBitcoinBalance(address: string, signal?: AbortSignal): Promise<BitcoinAddressStats> {
  if (!/^(bc1[a-zA-HJ-NP-Z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address)) {
    throw new Error("That is not a valid Bitcoin address.");
  }
  const response = await fetch(BITCOIN_EXPLORER + "/api/address/" + encodeURIComponent(address), {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error("Bitcoin balance service responded " + response.status + ".");
  }
  return parseMempoolAddressStats(await response.json());
}

/** Format satoshis as an exact BTC decimal string (no float rounding). */
export function formatBtc(sats: bigint): string {
  const negative = sats < 0n;
  const digits = (negative ? -sats : sats).toString().padStart(9, "0");
  const whole = digits.slice(0, -8).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = digits.slice(-8).replace(/0+$/, "");
  return (negative ? "-" : "") + whole + (frac ? "." + frac : "");
}
