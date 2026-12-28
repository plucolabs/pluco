/**
 * Portfolio valuation for the embedded wallet: ETH balance, any ERC-20 balances, and their
 * USD value using the Chainlink ETH/USD feed on Base and Uniswap quotes for each token.
 *
 * Safety: the Chainlink round must be fresh and complete or valuation
 * fails honestly; WETH is priced 1:1 with ETH (redeemable), never by
 * quoting WETH into itself; saved-token lists are deduped and capped;
 * and an unpriceable non-zero holding makes the total unknown
 * (null + complete=false), never silently $0.
 */

import { Contract, formatUnits, type JsonRpcProvider } from "ethers";
import { baseProvider, readEthBalance, readToken, type TokenBalance } from "./assets.ts";
import { quoteBest, WETH_BASE } from "./swap.ts";
import { MAX_SAVED_TOKENS, chainlinkRoundFresh, dedupeCapAddresses } from "./trader-safety.ts";

export const ETH_USD_FEED_BASE = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70";
/** Chainlink ETH/USD on Base heartbeat is ~20 minutes; allow 1 hour. */
export const ETH_USD_MAX_AGE_SECONDS = 3_600;

const FEED_ABI = ["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"];

export type Holding = TokenBalance & { usd: number | null };

export type Portfolio = {
  owner: string;
  eth: bigint;
  ethUsd: number;
  ethValueUsd: number;
  tokens: Holding[];
  /** Sum of everything that could be priced. */
  knownTotalUsd: number;
  /** Full total, or null when a non-zero holding could not be priced. */
  totalUsd: number | null;
  complete: boolean;
};

/** ETH price in USD from the Chainlink feed on Base (8 decimals). */
export async function readEthUsd(provider: JsonRpcProvider = baseProvider()): Promise<number> {
  const feed = new Contract(ETH_USD_FEED_BASE, FEED_ABI, provider);
  const round = await feed.latestRoundData();
  const parsed = {
    roundId: BigInt(round[0]),
    answer: BigInt(round[1]),
    startedAt: BigInt(round[2]),
    updatedAt: BigInt(round[3]),
    answeredInRound: BigInt(round[4]),
  };
  if (!chainlinkRoundFresh(parsed, Math.floor(Date.now() / 1000), ETH_USD_MAX_AGE_SECONDS)) {
    throw new Error("The ETH price feed returned a stale or incomplete round, so valuation is unavailable right now.");
  }
  return Number(parsed.answer) / 1e8;
}

/** USD value of a token amount, by quoting it to WETH on Uniswap and pricing WETH with the feed. */
export async function tokenUsdValue(token: TokenBalance, ethUsd: number, provider: JsonRpcProvider = baseProvider()): Promise<number | null> {
  if (!Number.isFinite(ethUsd) || ethUsd <= 0) return null;
  if (token.raw === 0n) return 0;
  // WETH is redeemable 1:1 for ETH; quoting WETH->WETH is meaningless.
  if (token.address.toLowerCase() === WETH_BASE.toLowerCase()) {
    const value = Number(formatUnits(token.raw, 18)) * ethUsd;
    return Number.isFinite(value) ? value : null;
  }
  try {
    const quote = await quoteBest(token.address, WETH_BASE, token.raw, provider);
    if (!quote) return null;
    const value = Number(formatUnits(quote.amountOut, 18)) * ethUsd;
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function readPortfolio(owner: string, tokenAddresses: string[], provider: JsonRpcProvider = baseProvider()): Promise<Portfolio> {
  const [eth, ethUsd] = await Promise.all([readEthBalance(owner, provider), readEthUsd(provider)]);
  const ethValueUsd = Number(formatUnits(eth, 18)) * ethUsd;

  const tokens: Holding[] = [];
  let complete = true;
  for (const address of dedupeCapAddresses(tokenAddresses, MAX_SAVED_TOKENS)) {
    try {
      const token = await readToken(address, owner, provider);
      const usd = await tokenUsdValue(token, ethUsd, provider);
      if (usd === null && token.raw > 0n) complete = false;
      tokens.push({ ...token, usd });
    } catch {
      // Not an ERC-20 on this chain; skip it, but the total is partial.
      complete = false;
    }
  }

  const knownTotalUsd = ethValueUsd + tokens.reduce((sum, token) => sum + (token.usd ?? 0), 0);
  return {
    owner, eth, ethUsd, ethValueUsd, tokens,
    knownTotalUsd,
    totalUsd: complete ? knownTotalUsd : null,
    complete,
  };
}
