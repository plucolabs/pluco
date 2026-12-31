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
  receipt?: { status?: unknown; hash?: unknown; transactionHash?: unknown } | null;
  replacement?: { hash?: unknown } | null;
  /** ethers TRANSACTION_REPLACED: cancelled flag (reason is above). */
  cancelled?: unknown;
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

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

function hashFromRecords(records: ErrorLike[]): string | null {
  for (const record of records) {
    for (const value of [record.txHash, record.hash, record.receipt?.hash, record.receipt?.transactionHash]) {
      if (typeof value === "string" && HASH_RE.test(value)) return value;
    }
  }
  return null;
}

/** User explicitly rejected in the wallet: proof nothing was broadcast. */
export function isUserRejection(cause: unknown): boolean {
  const records = chain(cause);
  const codes = records.map((record) => record.code);
  const text = records.map(textOf).join(" ");
  return codes.includes(4001) || codes.includes("4001") || codes.includes("ACTION_REJECTED") ||
    /user (rejected|denied|cancelled|canceled)|request rejected|rejected the request/i.test(text);
}

export type ReplacedOutcome = "confirmed" | "failed" | "unknown";

/**
 * Classify an ethers TRANSACTION_REPLACED error by its reason + the
 * replacement receipt status:
 * - "repriced" + status 1: same to/value/data at a higher fee — the
 *   original intent CONFIRMED onchain under the replacement hash.
 * - "cancelled" (any status) or status 0: the original definitively
 *   did not settle — FAILED, signing may unlock.
 * - any other replacement ("replaced", missing/unknown reason) with
 *   status 1: a DIFFERENT transaction settled in its place; what it
 *   did is not this flow's outcome — UNKNOWN, signing stays locked.
 * Returns null when the error is not a replaced-transaction error.
 */
export function replacedTransactionOutcome(cause: unknown): ReplacedOutcome | null {
  for (const record of chain(cause)) {
    if (record.code !== "TRANSACTION_REPLACED") continue;
    const status = record.receipt && typeof record.receipt === "object"
      ? Number(record.receipt.status)
      : Number.NaN;
    const reason = typeof record.reason === "string" ? record.reason : null;
    if (reason === "repriced" && status === 1) return "confirmed";
    // ethers sets cancelled=true for BOTH "cancelled" and "replaced", so
    // the flag alone proves nothing: only the explicit "cancelled"
    // reason (or a status-0 replacement receipt) is a definite failure.
    if (reason === "cancelled" || status === 0) return "failed";
    return "unknown";
  }
  return null;
}

/**
 * The only post-broadcast outcomes that definitively unlock a flow as
 * FAILED: a receipt with status 0 (reverted), or a replacement that
 * cancelled the original / reverted itself. A repriced replacement
 * that confirmed is a success (see replacedTransactionOutcome), and
 * any other replacement is outcome-unknown — neither is a definite
 * failure. Every other error after a hash exists / a send was
 * attempted is outcome unknown, so signing stays locked.
 */
export function isDefiniteReceiptFailure(cause: unknown): boolean {
  const records = chain(cause);
  if (records.some((record) => record.code === "RECEIPT_FAILED")) return true;
  if (replacedTransactionOutcome(cause) === "failed") return true;
  if (replacedTransactionOutcome(cause) !== null) return false;
  for (const record of records) {
    const receipt = record.receipt;
    if (receipt && typeof receipt === "object" && Number(receipt.status) === 0) return true;
  }
  return false;
}

/** Error for "broadcast may have happened, outcome unknown" (locked). */
export function outcomeUnknownError(
  label: string,
  txHash: string | null,
  chainName = "Base",
  cause?: unknown,
): Error & { code: string; txHash: string | null } {
  const explorer = chainName === "Base" ? "BaseScan" : chainName + "'s explorer";
  const detail = cause instanceof Error && cause.message ? " (" + cause.message.slice(0, 160) + ")" : "";
  const error = new Error(
    label + " was submitted, outcome unknown — it may still confirm. Check " +
    (txHash ? "the transaction on " + explorer : "your address on " + explorer) +
    " before retrying; do not submit again until you know whether it confirmed." +
    (txHash ? " Tx: " + txHash : "") + detail
  ) as Error & { code: string; txHash: string | null };
  error.code = "OUTCOME_UNKNOWN";
  error.txHash = txHash;
  return error;
}

/** Error for a receipt that definitively shows failure (status 0 / replaced). */
export function receiptFailedError(
  label: string,
  txHash: string,
  chainName = "Base",
  status: number | null = 0,
): Error & { code: string; txHash: string } {
  const error = new Error(
    label + " did not confirm successfully on " + chainName +
    " (receipt status " + String(status ?? "none") + "). It reverted or was cancelled, so nothing settled from this transaction. Tx: " + txHash
  ) as Error & { code: string; txHash: string };
  error.code = "RECEIPT_FAILED";
  error.txHash = txHash;
  return error;
}

export type BroadcastTxLike = {
  hash: string;
  wait: (confirms?: number, timeout?: number) => Promise<{ status: number | null } | null>;
};

/**
 * Await a broadcast transaction's receipt under outcome-unknown rules:
 * status 1 returns, status 0 / replaced-with-receipt throws a definite
 * failure, and ANY other wait error (timeout, network, missing receipt)
 * throws outcome-unknown carrying the hash so callers keep the lock.
 */
export async function awaitBroadcastReceipt<T extends BroadcastTxLike>(
  tx: T,
  label: string,
  chainName = "Base",
  timeoutMs = 180_000,
): Promise<T> {
  let receipt: { status: number | null } | null;
  try {
    receipt = await tx.wait(1, timeoutMs);
  } catch (cause) {
    // Repriced + status 1: the same transaction confirmed at a higher
    // fee under the replacement hash — that is a confirmation, not a
    // failure. The original hash is returned so activity rows recorded
    // at submission settle against the hash they were keyed by.
    if (replacedTransactionOutcome(cause) === "confirmed") return tx;
    if (isDefiniteReceiptFailure(cause)) {
      const records = chain(cause);
      const receiptRecord = records.find((record) => record.receipt && typeof record.receipt === "object");
      const status = receiptRecord?.receipt?.status;
      throw receiptFailedError(label, tx.hash, chainName, typeof status === "number" ? status : null);
    }
    // Includes other replacements with status 1: a different
    // transaction settled, so this flow's outcome stays unknown/locked.
    throw outcomeUnknownError(label, tx.hash, chainName, cause);
  }
  if (receipt && receipt.status === 1) return tx;
  if (receipt && receipt.status === 0) throw receiptFailedError(label, tx.hash, chainName, 0);
  throw outcomeUnknownError(label, tx.hash, chainName);
}

/**
 * Run a send attempt + receipt wait as one guarded broadcast. A user
 * rejection before broadcast rethrows as-is (nothing was sent); any
 * other send error may mean the node accepted the transaction but the
 * reply was lost, so it becomes outcome-unknown (hash unknown) and the
 * caller must lock instead of offering a blind retry.
 */
export async function guardBroadcast<T extends BroadcastTxLike>(
  attempt: () => Promise<T>,
  label: string,
  chainName = "Base",
  onSubmitted?: (hash: string) => void,
  timeoutMs = 180_000,
): Promise<T> {
  let tx: T;
  try {
    tx = await attempt();
  } catch (cause) {
    if (isUserRejection(cause)) throw cause;
    if (isDefiniteReceiptFailure(cause)) throw cause;
    // A replaced error surfacing from the send itself is never a
    // definite failure unless cancelled/status-0 (handled above):
    // repriced-confirmed here has no tx object to return, and other
    // replacements are unknown — both lock as outcome-unknown.
    throw outcomeUnknownError(label, hashFromRecords(chain(cause)), chainName, cause);
  }
  onSubmitted?.(tx.hash);
  return awaitBroadcastReceipt(tx, label, chainName, timeoutMs);
}

/**
 * Classify a wallet/provider/contract failure into a stable kind with a
 * safe message. `fallback` is used only for genuinely unknown failures.
 */
export function classifyTxError(cause: unknown, fallback = "The transaction failed. Check BaseScan before retrying."): ClassifiedTxError {
  const records = chain(cause);
  const codes = records.map((record) => record.code);
  const text = records.map(textOf).join(" ");
  const txHash = hashFromRecords(records);

  // Replaced but not a definite failure (repriced-confirmed escaping
  // the receipt wait, or another transaction replaced this one): never
  // "failed" — lock as outcome-unknown and check the explorer.
  const replacedOutcome = replacedTransactionOutcome(cause);
  if (replacedOutcome !== null && replacedOutcome !== "failed") {
    return {
      kind: "receipt-timeout",
      message: replacedOutcome === "confirmed"
        ? "The transaction was repriced and confirmed under a replacement hash — check the explorer before retrying; do not submit again." +
          (txHash ? " Tx: " + txHash : "")
        : "The transaction was replaced by a different transaction, so its outcome is unknown — check the explorer before retrying; do not submit again until you know what settled." +
          (txHash ? " Tx: " + txHash : ""),
      txHash,
    };
  }
  // Definite post-broadcast failure (receipt status 0, or a cancelled /
  // reverted replacement): the only outcome that unlocks a flow.
  if (isDefiniteReceiptFailure(cause)) {
    const own = cause instanceof Error ? cause.message : "";
    return {
      kind: "revert",
      message: own && own.length < 400
        ? own
        : "The transaction reverted or was replaced onchain, so nothing settled from it. Refresh the onchain state before retrying." +
          (txHash ? " Tx: " + txHash : ""),
      txHash,
    };
  }
  // Outcome unknown: an explicit outcome-unknown/receipt-timeout error,
  // or ANY other error carrying a submitted hash. Once a hash exists the
  // transaction may still land, so this is never "failed" and callers
  // must keep the flow locked until the user checks the explorer.
  if (
    RECEIPT_TIMEOUT_RE.test(text) ||
    codes.includes("RECEIPT_TIMEOUT") ||
    codes.includes("OUTCOME_UNKNOWN") ||
    txHash !== null
  ) {
    const own = cause instanceof Error ? cause.message : "";
    return {
      kind: "receipt-timeout",
      message: own && (codes.includes("OUTCOME_UNKNOWN") || /outcome unknown/i.test(own))
        ? own
        : "Transaction submitted, outcome unknown — no receipt arrived in time. " +
          "Check it on the explorer before retrying; do not submit again until you know whether it confirmed." +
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
 * Bound a provider-supplied gas limit against a local estimate: at most
 * estimate + 50% headroom, and never below the estimate itself — a
 * quoted limit under the local estimate would run out of gas mid-swap
 * and burn the fee for nothing. `capped` means the quote was adjusted
 * in either direction.
 */
export function capGasLimit(quoted: bigint | null | undefined, estimate: bigint): { gasLimit: bigint; capped: boolean } {
  const ceiling = estimate + estimate / 2n;
  if (quoted === null || quoted === undefined || quoted <= 0n) {
    return { gasLimit: ceiling, capped: false };
  }
  if (quoted > ceiling) return { gasLimit: ceiling, capped: true };
  if (quoted < estimate) return { gasLimit: estimate, capped: true };
  return { gasLimit: quoted, capped: false };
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
