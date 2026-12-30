/**
 * Shared transaction-safety helpers: error classification, Base/account
 * assertions, and pure money math used at signing decision points.
 *
 * Pure and dependency-free so it can be unit-tested directly and imported
 * from any client flow without pulling in a provider.
 */

export const BASE_CHAIN_ID = 8453;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export type TxErrorKind =
  | "chain-switch"
  | "rejected"
  | "revert"
  | "network"
  | "timeout"
  | "receipt-timeout"
  | "insufficient"
  | "validation"
  | "unknown";

export type ClassifiedTxError = {
  kind: TxErrorKind;
  /** Safe, user-facing message. Never contains raw provider payloads. */
  message: string;
  /** Transaction hash when one was submitted before the failure. */
  txHash: string | null;
};

type ErrorLike = {
  code?: unknown;
  message?: unknown;
  shortMessage?: unknown;
  reason?: unknown;
  txHash?: unknown;
  hash?: unknown;
  error?: unknown;
  info?: { error?: unknown } | null;
  cause?: unknown;
};

function asRecord(value: unknown): ErrorLike | null {
  return value && typeof value === "object" ? (value as ErrorLike) : null;
}

/** Walk nested provider/ethers wrappers (error, info.error, cause). */
function chain(cause: unknown): ErrorLike[] {
  const out: ErrorLike[] = [];
  let current: unknown = cause;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    const record = asRecord(current);
    if (!record) break;
    out.push(record);
    current = record.info?.error ?? record.error ?? record.cause ?? null;
    if (current === record) break;
  }
  return out;
}

function textOf(record: ErrorLike): string {
  return [record.shortMessage, record.reason, record.message]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
}

const RECEIPT_TIMEOUT_RE =
  /no receipt arrived|receipt.*timed?\s?out|submitted.*outcome unknown|outcome unknown.*check/i;

/**
 * Classify a wallet/provider/contract failure into a stable kind with a
 * safe message. `fallback` is used only for genuinely unknown failures.
 */
export function classifyTxError(cause: unknown, fallback = "The transaction failed. Check BaseScan before retrying."): ClassifiedTxError {
  const records = chain(cause);
  const codes = records.map((record) => record.code);
  const text = records.map(textOf).join(" ");
  const hashRecord = records.find(
    (record) => typeof record.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(record.txHash)
  );
  const txHash = hashRecord ? (hashRecord.txHash as string) : null;

  // A submitted transaction whose receipt never arrived: outcome is
  // unknown, never "failed". Callers must keep the flow locked.
  if (RECEIPT_TIMEOUT_RE.test(text) || codes.includes("RECEIPT_TIMEOUT")) {
    return {
      kind: "receipt-timeout",
      message:
        "Transaction submitted, outcome unknown — no receipt arrived in time. " +
        "Check it on BaseScan before retrying; do not submit again until you know whether it confirmed." +
        (txHash ? " Tx: " + txHash : ""),
      txHash,
    };
  }
  // A rejected/failed network switch is its own outcome, distinct from a
  // rejected transaction signature: no transaction was ever presented.
  // Callers tag switchChain failures with CHAIN_SWITCH_REJECTED; the text
  // patterns cover wallets that name the switch in their own message.
  if (
    codes.includes("CHAIN_SWITCH_REJECTED") ||
    /wallet_switchEthereumChain|switch(ing)? (to )?(the )?(base|network|chain)[^.]*(rejected|denied|cancelled|canceled|failed)|user (rejected|denied|cancelled|canceled)[^.]*switch/i.test(text)
  ) {
    return {
      kind: "chain-switch",
      message:
        "The network switch to Base was not approved in your wallet, so nothing was sent. " +
        "Approve the switch to Base (chain 8453) and try again.",
      txHash: null,
    };
  }
  if (codes.includes(4001) || codes.includes("4001") || codes.includes("ACTION_REJECTED") || /user (rejected|denied)|request rejected|rejected the request/i.test(text)) {
    return { kind: "rejected", message: "Transaction cancelled in wallet. Nothing was sent.", txHash: null };
  }
  if (codes.includes("INSUFFICIENT_FUNDS") || /insufficient funds|insufficient balance/i.test(text)) {
    return {
      kind: "insufficient",
      message: "Insufficient balance for this amount plus gas.",
      txHash: null,
    };
  }
  if (
    codes.includes("CALL_EXCEPTION") ||
    codes.includes("UNPREDICTABLE_GAS_LIMIT") ||
    /execution reverted|revert(ed)?\b|missing revert data/i.test(text)
  ) {
    const reason = records.map((record) => record.reason).find(
      (value): value is string => typeof value === "string" && value.length > 0 && value.length < 160
    );
    return {
      kind: "revert",
      message: reason
        ? "The transaction would revert onchain: " + reason
        : "The transaction would revert onchain, so it was not sent (or did not settle). Refresh the onchain state before retrying.",
      txHash,
    };
  }
  if (
    codes.includes("TIMEOUT") ||
    /timed?\s?out|timeout/i.test(text)
  ) {
    return {
      kind: "timeout",
      message: "The request timed out. Nothing is known to have been sent — check the explorer for your address before retrying.",
      txHash,
    };
  }
  if (
    codes.includes("NETWORK_ERROR") ||
    codes.includes("SERVER_ERROR") ||
    codes.includes(-32011) ||
    /failed to fetch|network|rate.?limit|too many requests|could not coalesce|connection (refused|reset)|econn/i.test(text)
  ) {
    return {
      kind: "network",
      message: "Could not reach the network (RPC or connection issue). Retry in a moment; check the explorer before resubmitting anything that may have been sent.",
      txHash,
    };
  }
  // Short, deliberate validation messages thrown by our own code pass through.
  const own = cause instanceof Error ? cause.message : "";
  if (own && own.length < 320 && !/0x[0-9a-fA-F]{64,}/.test(own)) {
    return { kind: "validation", message: own, txHash };
  }
  return { kind: "unknown", message: fallback, txHash };
}

/** Error carrying the submitted hash, for receipt waits that time out. */
export function receiptTimeoutError(label: string, txHash: string, chainName = "Base"): Error & { code: string; txHash: string } {
  const explorer = chainName === "Base" ? "BaseScan" : chainName + "'s explorer";
  const error = new Error(
    label + " was submitted, outcome unknown — no receipt arrived in time. Check the transaction on " + explorer + " before retrying. Tx: " + txHash
  ) as Error & { code: string; txHash: string };
  error.code = "RECEIPT_TIMEOUT";
  error.txHash = txHash;
  return error;
}

export function isZeroAddress(value: string): boolean {
  return value.trim().toLowerCase() === ZERO_ADDRESS;
}

/**
 * Assert the wallet is on the expected chain and signing as the expected
 * account. Pure: callers read chain/account immediately before each
 * transaction.
 */
export function assertChainAndAccount(
  actualChainId: number | bigint | null | undefined,
  actualAccount: string | null | undefined,
  expectedAccount: string | null | undefined,
  expectedChainId: number,
  chainName = "chain " + expectedChainId
): void {
  if (actualChainId === null || actualChainId === undefined || Number(actualChainId) !== expectedChainId) {
    throw new Error("Wallet is not on " + chainName + " (chain " + expectedChainId + "). Switch to " + chainName + " before signing — nothing was sent.");
  }
  if (!actualAccount || !expectedAccount || actualAccount.toLowerCase() !== expectedAccount.toLowerCase()) {
    throw new Error("The wallet account changed. Reconnect the expected account before signing — nothing was sent.");
  }
}

/**
 * Assert the wallet is on Base (8453) and signing as the expected account.
 * Pure: callers read chain/account immediately before each transaction.
 */
export function assertBaseAndAccount(
  actualChainId: number | bigint | null | undefined,
  actualAccount: string | null | undefined,
  expectedAccount: string | null | undefined
): void {
  if (actualChainId === null || actualChainId === undefined || Number(actualChainId) !== BASE_CHAIN_ID) {
    throw new Error("Wallet is not on Base (chain 8453). Switch to Base before signing — nothing was sent.");
  }
  if (!actualAccount || !expectedAccount || actualAccount.toLowerCase() !== expectedAccount.toLowerCase()) {
    throw new Error("The wallet account changed. Reconnect the expected account before signing — nothing was sent.");
  }
}

type SignerLike = {
  getAddress: () => Promise<string>;
  provider?: { getNetwork: () => Promise<{ chainId: bigint | number }> } | null;
};

/** Read chain + account from a signer right now and assert both are on Base. */
export async function assertSignerOnBase(signer: SignerLike, expectedAccount: string): Promise<void> {
  if (!signer.provider) {
    throw new Error("Wallet provider is unavailable, so the network could not be verified. Nothing was sent.");
  }
  const [network, address] = await Promise.all([signer.provider.getNetwork(), signer.getAddress()]);
  assertBaseAndAccount(network.chainId, address, expectedAccount);
}

/** Read chain + account from a signer right now and assert both match the expected chain. */
export async function assertSignerOnChain(
  signer: SignerLike,
  expectedAccount: string,
  expectedChainId: number,
  chainName?: string
): Promise<void> {
  if (!signer.provider) {
    throw new Error("Wallet provider is unavailable, so the network could not be verified. Nothing was sent.");
  }
  const [network, address] = await Promise.all([signer.provider.getNetwork(), signer.getAddress()]);
  assertChainAndAccount(network.chainId, address, expectedAccount, expectedChainId, chainName);
}

/** Exact ETH decimal string for a wei amount (no float rounding). */
export function exactEth(wei: bigint): string {
  const negative = wei < 0n;
  const digits = (negative ? -wei : wei).toString().padStart(19, "0");
  const whole = digits.slice(0, -18);
  const frac = digits.slice(-18).replace(/0+$/, "");
  return (negative ? "-" : "") + whole + (frac ? "." + frac : "");
}

/** Minimum out for a slippage tolerance in basis points (floored). */
export function minOutForSlippage(amountOut: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
    throw new Error("Invalid slippage tolerance.");
  }
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * Check a router's toAmountMin really reflects the requested slippage:
 * it must be at least the exact slippage floor of toAmount — no
 * provider rounding/fee slack. Anything lower means the quote would
 * let the trade settle below the tolerance the user selected.
 */
export function toAmountMinMatchesSlippage(toAmount: bigint, toAmountMin: bigint, slippageBps: number): boolean {
  if (toAmount <= 0n || toAmountMin <= 0n || toAmountMin > toAmount) return false;
  return toAmountMin >= minOutForSlippage(toAmount, slippageBps);
}

/**
 * Cap a provider-supplied gas limit against a local estimate: at most
 * estimate + 50% headroom. A wildly inflated limit only risks a larger
 * gas burn on revert, never a better outcome.
 */
export function capGasLimit(quoted: bigint | null | undefined, estimate: bigint): { gasLimit: bigint; capped: boolean } {
  const ceiling = estimate + estimate / 2n;
  if (quoted === null || quoted === undefined || quoted <= 0n) {
    return { gasLimit: ceiling, capped: false };
  }
  return quoted > ceiling ? { gasLimit: ceiling, capped: true } : { gasLimit: quoted, capped: false };
}

export function quoteExpired(quotedAtMs: number, nowMs: number, ttlMs = 30_000): boolean {
  return !Number.isFinite(quotedAtMs) || quotedAtMs <= 0 || nowMs - quotedAtMs > ttlMs;
}

/** Settlement/manager contracts must be the configured marketplace (or its legacy predecessor). */
export function isAllowedMarketplace(
  address: string | null | undefined,
  config: { marketplace?: string | null; legacyMarketplace?: string | null; unifiedMarketplace?: string | null }
): boolean {
  if (!address || isZeroAddress(address)) return false;
  return [config.marketplace, config.legacyMarketplace, config.unifiedMarketplace].some(
    (allowed) => Boolean(allowed) && allowed!.toLowerCase() === address.toLowerCase()
  );
}
