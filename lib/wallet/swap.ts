/**
 * Token swaps on Base through Uniswap V3 (SwapRouter02 + QuoterV2).
 *
 * Quote first, then swap with the quoted minimum out. Works for any ERC-20 pair that has a
 * pool; ETH is wrapped as WETH for the router.
 *
 * Money-safety: quotes carry a timestamp and expire after 30s, slippage is
 * fixed at 0.5% (50 bps) with an explicit minimum-out, balances are checked
 * before approval/signing, an RPC failure is distinguished from "no pool",
 * the swap is simulated before signing, and the receipt is awaited.
 */

import { Contract, formatUnits, getAddress, type HDNodeWallet, type JsonRpcProvider } from "ethers";
import { assertSignerOnBase, guardBroadcast, minOutForSlippage, quoteExpired } from "../tx-errors.ts";
import { approveExactAmount, assertGasAffordable, baseProvider, checkedContract } from "./assets.ts";

export const WETH_BASE = "0x4200000000000000000000000000000000000006";
export const SWAP_ROUTER_02_BASE = "0x2626664c2603336E57B271c5C0b26F421741e481";
export const QUOTER_V2_BASE = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a";
export const LEGACY_SLIPPAGE_BPS = 50; // 0.5%
export const QUOTE_TTL_MS = 30_000;

/** Fee tiers Uniswap V3 pools use on Base, in hundredths of a bip. */
export const FEE_TIERS = [100, 500, 3000, 10000] as const;

const QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
];

const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)",
];

export type Quote = {
  tokenIn: string;
  tokenOut: string;
  fee: number;
  amountIn: bigint;
  amountOut: bigint;
  /** Minimum received at the fixed 0.5% slippage tolerance. */
  amountOutMin: bigint;
  slippageBps: number;
  /** Epoch ms when the quote fetch STARTED; swaps refuse quotes older than 30s. */
  quotedAt: number;
  /** Account the quote was taken for; execution must match it. */
  account: string | null;
  /** Unverified-token acknowledgement captured with the quote. */
  acknowledgeUnverified: boolean;
};

export type QuoteOptions = {
  account?: string | null;
  acknowledgeUnverified?: boolean;
};

function isNetworkFailure(cause: unknown): boolean {
  const code = (cause as { code?: unknown } | null)?.code;
  if (code === "NETWORK_ERROR" || code === "SERVER_ERROR" || code === "TIMEOUT" || code === -32011) return true;
  const message = cause instanceof Error ? cause.message : String(cause);
  return /failed to fetch|network|rate.?limit|too many requests|timed?\s?out|could not coalesce/i.test(message);
}

/**
 * Best quote across the fee tiers for one exact-in trade.
 * Returns null only when the quoter answered and no pool exists; an RPC
 * failure throws, so "no pool" is never claimed on a dead endpoint.
 */
export async function quoteBest(tokenIn: string, tokenOut: string, amountIn: bigint, provider: JsonRpcProvider = baseProvider(), options: QuoteOptions = {}): Promise<Quote | null> {
  const checkedIn = checkedContract(tokenIn, "input token contract");
  const checkedOut = checkedContract(tokenOut, "output token contract");
  if (checkedIn.toLowerCase() === checkedOut.toLowerCase()) {
    throw new Error("Choose two different tokens — swapping a token for itself is not a trade.");
  }
  if (amountIn <= 0n) throw new Error("Enter an amount greater than zero.");
  // Quote age runs from fetch start, not from when the last fee-tier
  // read happened to land.
  const quotedAt = Date.now();
  const quoter = new Contract(QUOTER_V2_BASE, QUOTER_ABI, provider);
  let best: Quote | null = null;
  let networkFailures = 0;
  let answered = 0;

  for (const fee of FEE_TIERS) {
    try {
      const result = await quoter.quoteExactInputSingle.staticCall({
        tokenIn: checkedIn,
        tokenOut: checkedOut,
        amountIn,
        fee,
        sqrtPriceLimitX96: 0n,
      });
      answered += 1;
      const amountOut = BigInt(result[0]);
      if (amountOut > 0n && (!best || amountOut > best.amountOut)) {
        best = {
          tokenIn: checkedIn,
          tokenOut: checkedOut,
          fee,
          amountIn,
          amountOut,
          amountOutMin: minOutForSlippage(amountOut, LEGACY_SLIPPAGE_BPS),
          slippageBps: LEGACY_SLIPPAGE_BPS,
          quotedAt,
          account: options.account ?? null,
          acknowledgeUnverified: options.acknowledgeUnverified === true,
        };
      }
    } catch (cause) {
      if (isNetworkFailure(cause)) networkFailures += 1;
      else answered += 1; // quoter reverted: no pool at this fee tier
    }
  }
  if (!best && networkFailures > 0 && answered === 0) {
    throw new Error("Could not read a quote from Base (RPC/network failure) — that does not mean no pool exists. Try again in a moment.");
  }
  if (!best && networkFailures > 0) {
    throw new Error("Quote reads partially failed on Base (RPC/network), so the best pool may have been missed. Try again in a moment.");
  }
  return best;
}

const ERC20_SPEND_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
];

/**
 * Execute the swap at the quoted fee tier. Slippage is fixed at 0.5%;
 * `slippageBps` may only tighten it, never widen past the quoted minimum.
 * Awaits approval and swap receipts; a receipt timeout throws with the hash.
 */
export async function swap(wallet: HDNodeWallet, quote: Quote, slippageBps = LEGACY_SLIPPAGE_BPS) {
  if (quote.amountIn <= BigInt(0) || quote.amountOut <= BigInt(0)) {
    throw new Error("Get a fresh quote before swapping.");
  }
  if (quoteExpired(quote.quotedAt, Date.now(), QUOTE_TTL_MS)) {
    throw new Error("This quote has expired (quotes are valid for 30 seconds). Get a fresh quote before swapping — nothing was sent.");
  }
  if (slippageBps > LEGACY_SLIPPAGE_BPS) {
    throw new Error("Slippage above 0.5% is not allowed in this wallet.");
  }
  const minOut = minOutForSlippage(quote.amountOut, slippageBps);
  if (quote.amountOutMin < minOutForSlippage(quote.amountOut, LEGACY_SLIPPAGE_BPS)) {
    throw new Error("The quote minimum-received is below the 0.5% slippage floor. Get a fresh quote — nothing was sent.");
  }
  // Any non-WETH side is a token entered by address: unverified unless
  // the acknowledgement was captured with this exact quote.
  const involvesUnverified =
    quote.tokenIn.toLowerCase() !== WETH_BASE.toLowerCase() ||
    quote.tokenOut.toLowerCase() !== WETH_BASE.toLowerCase();
  if (involvesUnverified && !quote.acknowledgeUnverified) {
    throw new Error("Acknowledge the unverified-token risk for this exact quote before swapping. Nothing was sent.");
  }
  // A decrypted device wallet has no provider; ethers cannot send without one.
  const signer = wallet.provider ? wallet : wallet.connect(baseProvider());
  const owner = await wallet.getAddress();
  if (!quote.account || quote.account.toLowerCase() !== owner.toLowerCase()) {
    throw new Error("This quote was not taken for this wallet account. Get a fresh quote — nothing was sent.");
  }
  await assertSignerOnBase(signer, owner);
  const router = new Contract(SWAP_ROUTER_02_BASE, ROUTER_ABI, signer);
  const params = {
    tokenIn: getAddress(quote.tokenIn),
    tokenOut: getAddress(quote.tokenOut),
    fee: quote.fee,
    recipient: owner,
    amountIn: quote.amountIn,
    amountOutMinimum: minOut,
    sqrtPriceLimitX96: 0n,
  };
  const provider = signer.provider;
  if (!provider) throw new Error("Wallet provider is unavailable. Nothing was sent.");

  if (quote.tokenIn.toLowerCase() === WETH_BASE.toLowerCase()) {
    // SwapRouter02 wraps the ETH sent with the call; without the value the
    // router would try to pull WETH the wallet may not hold.
    const [balance, gas, feeData] = await Promise.all([
      provider.getBalance(owner),
      router.exactInputSingle.estimateGas(params, { value: quote.amountIn }),
      provider.getFeeData(),
    ]);
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (balance < quote.amountIn + (gasPrice ? gas * gasPrice : 0n)) {
      throw new Error("ETH amount plus Base gas exceeds your balance (" + formatUnits(balance, 18) + " ETH). Nothing was sent.");
    }
    await router.exactInputSingle.staticCall(params, { value: quote.amountIn });
    if (quoteExpired(quote.quotedAt, Date.now(), QUOTE_TTL_MS)) {
      throw new Error("The quote expired before signing. Get a fresh quote — nothing was sent.");
    }
    await assertSignerOnBase(signer, owner);
    return guardBroadcast(() => router.exactInputSingle(params, { value: quote.amountIn, chainId: 8453 }), "Swap");
  }

  const token = new Contract(getAddress(quote.tokenIn), ERC20_SPEND_ABI, signer);
  const [balance, allowance] = await Promise.all([
    token.balanceOf(owner) as Promise<bigint>,
    token.allowance(owner, SWAP_ROUTER_02_BASE) as Promise<bigint>,
  ]);
  if (BigInt(balance) < quote.amountIn) {
    throw new Error("Swap amount exceeds your token balance. Nothing was sent.");
  }
  if (BigInt(allowance) < quote.amountIn) {
    // Simulate + false-return + gas + USDT zero-first + allowance
    // re-read, all inside the shared approval helper.
    await approveExactAmount({
      signer,
      account: owner,
      tokenAddress: quote.tokenIn,
      spender: SWAP_ROUTER_02_BASE,
      amount: quote.amountIn,
      chainId: 8453,
      assertBeforeSign: () => assertSignerOnBase(signer, owner),
    });
    // Approval can outlive the quote; never execute a stale quote after it.
    if (quoteExpired(quote.quotedAt, Date.now(), QUOTE_TTL_MS)) {
      throw new Error("Token approval confirmed, but the quote expired while waiting. Get a fresh quote before swapping — no swap was sent. The exact-amount router allowance remains until used or revoked (revoke it in the wallet Swap pane).");
    }
  }
  await router.exactInputSingle.staticCall(params);
  await assertGasAffordable(signer, owner, () => router.exactInputSingle.estimateGas(params) as Promise<bigint>, "swap");
  if (quoteExpired(quote.quotedAt, Date.now(), QUOTE_TTL_MS)) {
    throw new Error("The quote expired before signing. Get a fresh quote — nothing was sent.");
  }
  await assertSignerOnBase(signer, owner);
  return guardBroadcast(() => router.exactInputSingle(params, { chainId: 8453 }), "Swap");
}
