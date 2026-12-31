/**
 * Shared signing preflights for unified-marketplace trades (buy / list /
 * make-offer / accept-offer): allowance, balance, NFT approval and
 * staticCall simulation, each failing with a clear, specific error before
 * anything is signed — and approvals re-read after confirmation, because a
 * confirmed approval tx whose allowance/approval does not read back must
 * stop the trade instead of letting it revert (or worse, half-settle).
 *
 * Structural contract types only: no ethers import, so the decision logic
 * is unit-tested with plain fakes.
 */

import { classifyTxError } from "../tx-errors.ts";

export type SentTxLike = { hash: string };
export type ReceiptLike = { status: number | null } | null;

export type Erc20Like = {
  balanceOf(owner: string): Promise<bigint>;
  allowance(owner: string, spender: string): Promise<bigint>;
  approve: {
    (spender: string, amount: bigint): Promise<SentTxLike>;
    staticCall(spender: string, amount: bigint): Promise<unknown>;
  };
};

export type Erc721Like = {
  ownerOf(tokenId: bigint): Promise<string>;
  getApproved(tokenId: bigint): Promise<string>;
  isApprovedForAll(owner: string, operator: string): Promise<boolean>;
  approve: {
    (to: string, tokenId: bigint): Promise<SentTxLike>;
    staticCall(to: string, tokenId: bigint): Promise<unknown>;
  };
};

/**
 * Simulate before signing; a simulation failure becomes a clear
 * "nothing was sent" error naming the step, never a raw provider payload
 * and never a wallet prompt for a transaction that would revert.
 */
export async function staticCallOrThrow<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    const classified = classifyTxError(cause, "The simulation failed for an unknown reason.");
    throw new Error(label + " simulation failed before signing, so nothing was sent. " + classified.message);
  }
}

/** Exact-amount approval is needed only when the allowance falls short. */
export function approvalNeeded(allowance: bigint, required: bigint): boolean {
  return allowance < required;
}

/** NFT approval satisfied by per-token approval or operator approval. */
export function nftApprovalSatisfied(
  approvedTo: string | null,
  approvedForAll: boolean | null,
  operator: string
): boolean {
  return approvedForAll === true ||
    (approvedTo !== null && approvedTo.toLowerCase() === operator.toLowerCase());
}

/** Throw the caller's clear message when a balance cannot cover a requirement. */
export function requireBalance(balance: bigint, required: bigint, message: string): void {
  if (balance < required) throw new Error(message);
}

/**
 * Gas-balance gate for value-free steps (approve/list/accept/cancel): a
 * zero ETH balance can never pay Base gas, and a known gas estimate above
 * the balance fails here with numbers instead of in the wallet. An unknown
 * estimate never invents a number — only the zero-balance fact is enforced.
 */
export function requireGasBalance(
  balanceWei: bigint,
  gasWei: bigint | null,
  formatEth: (wei: bigint) => string,
  step: string
): void {
  if (balanceWei <= 0n) {
    throw new Error(
      "Insufficient ETH for Base gas: this wallet holds 0 ETH, so it cannot pay gas to " +
        step + ". Fund the wallet with Base ETH first — nothing was sent."
    );
  }
  if (gasWei !== null && balanceWei < gasWei) {
    throw new Error(
      "Insufficient ETH for Base gas to " + step + ": estimated gas is about " +
        formatEth(gasWei) + " ETH and this wallet holds " + formatEth(balanceWei) +
        " ETH. Fund the wallet first — nothing was sent."
    );
  }
}

/** Gas estimate in wei from an estimate + fee data; null when unknown. */
export async function estimateGasWei(
  estimate: () => Promise<bigint>,
  feeData: () => Promise<{ maxFeePerGas: bigint | null; gasPrice: bigint | null }>
): Promise<bigint | null> {
  try {
    const [units, fees] = await Promise.all([estimate(), feeData()]);
    const price = fees.maxFeePerGas ?? fees.gasPrice;
    return price ? BigInt(units) * BigInt(price) : null;
  } catch {
    return null;
  }
}

export type ApprovalDeps = {
  assertNow?: () => Promise<void>;
  waitReceipt: (tx: SentTxLike, label: string) => Promise<ReceiptLike>;
  onNotice?: (message: string) => void;
  onSubmitted?: (hash: string) => void;
};

/**
 * ERC-20 allowance preflight + exact-amount approval when short:
 * balance and allowance read fresh, approve simulated (a false return is
 * a failure, not a success), chain/account re-asserted, receipt awaited,
 * and the allowance re-read before the caller may spend it.
 */
export async function ensureTokenApproval(input: {
  token: Erc20Like;
  account: string;
  spender: string;
  amount: bigint;
  /** Human amount, e.g. "25 USDC", for notices/errors. */
  amountText: string;
  formatAmount: (value: bigint) => string;
  purpose: string;
} & ApprovalDeps): Promise<{ approvedNow: boolean; allowance: bigint }> {
  const [balance, allowance] = await Promise.all([
    input.token.balanceOf(input.account).then(BigInt),
    input.token.allowance(input.account, input.spender).then(BigInt),
  ]).catch((cause: unknown) => {
    throw new Error(
      "Your token balance/allowance could not be read from Base, so whether this " +
        input.purpose + " is affordable is unknown. Nothing was sent — retry in a moment. (" +
        classifyTxError(cause, "read failed").message + ")"
    );
  });
  requireBalance(
    balance,
    input.amount,
    "Insufficient balance: this " + input.purpose + " needs " + input.amountText +
      " and your wallet holds " + input.formatAmount(balance) + ". Nothing was sent."
  );
  if (!approvalNeeded(allowance, input.amount)) {
    return { approvedNow: false, allowance };
  }
  input.onNotice?.(
    "Approving exactly " + input.amountText + " for the marketplace. That approval " +
      "persists until spent or revoked, including if the " + input.purpose + " then fails."
  );
  const simulated = await staticCallOrThrow("Token approval", () =>
    input.token.approve.staticCall(input.spender, input.amount));
  if (simulated === false) {
    throw new Error(
      "Token approval simulation returned false, so the token would not grant the " +
        input.amountText + " allowance. Nothing was sent."
    );
  }
  await input.assertNow?.();
  const approval = await input.token.approve(input.spender, input.amount);
  input.onSubmitted?.(approval.hash);
  const receipt = await input.waitReceipt(approval, "Token approval");
  if (!receipt || receipt.status !== 1) {
    throw new Error("Token approval did not confirm successfully. The " + input.purpose + " was not sent.");
  }
  const after = BigInt(await input.token.allowance(input.account, input.spender));
  if (after < input.amount) {
    throw new Error(
      "Token approval confirmed, but the re-read allowance (" + input.formatAmount(after) +
        ") is below the required " + input.amountText + ". The " + input.purpose +
        " was not sent — check the explorer before retrying."
    );
  }
  return { approvedNow: true, allowance: after };
}

/**
 * Read NFT approval state for an operator. A failed read is unknown and
 * throws a clear retry error — it is never treated as "not approved"
 * (which would send a needless approval) or "approved" (which would let
 * the trade revert).
 */
export async function readNftApproval(input: {
  nft: Erc721Like;
  tokenId: bigint;
  owner: string;
  operator: string;
}): Promise<boolean> {
  const [approvedTo, approvedForAll] = await Promise.all([
    input.nft.getApproved(input.tokenId).then(String).catch(() => null),
    input.nft.isApprovedForAll(input.owner, input.operator).then(Boolean).catch(() => null),
  ]);
  if (nftApprovalSatisfied(approvedTo, approvedForAll, input.operator)) return true;
  if (approvedTo === null || approvedForAll === null) {
    // One leg unreadable and the other does not prove approval: unknown,
    // not "not approved" (which would send a needless approval).
    throw new Error(
      "The marketplace NFT approval for this token could not be fully read from Base, so " +
        "whether it can settle is unknown. Nothing was sent — retry in a moment."
    );
  }
  return false;
}

/**
 * NFT approval preflight + per-token approval when missing, with the
 * approval re-read after confirmation before the caller lists/accepts.
 */
export async function ensureNftApproval(input: {
  nft: Erc721Like;
  tokenId: bigint;
  owner: string;
  operator: string;
  purpose: string;
} & ApprovalDeps): Promise<{ approvedNow: boolean }> {
  if (await readNftApproval(input)) return { approvedNow: false };
  input.onNotice?.(
    "Approving the marketplace (" + input.operator + ") for this token only. That " +
      "approval persists until the token transfers or you revoke it, including if the " +
      input.purpose + " then fails."
  );
  await staticCallOrThrow("NFT approval", () =>
    input.nft.approve.staticCall(input.operator, input.tokenId));
  await input.assertNow?.();
  const approval = await input.nft.approve(input.operator, input.tokenId);
  input.onSubmitted?.(approval.hash);
  const receipt = await input.waitReceipt(approval, "NFT approval");
  if (!receipt || receipt.status !== 1) {
    throw new Error("NFT approval did not confirm successfully. The " + input.purpose + " was not sent.");
  }
  if (!(await readNftApproval(input))) {
    throw new Error(
      "NFT approval confirmed, but the marketplace still does not read as approved for " +
        "this token on Base. The " + input.purpose + " was not sent — check the explorer before retrying."
    );
  }
  return { approvedNow: true };
}
