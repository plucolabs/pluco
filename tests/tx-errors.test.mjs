import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertBaseAndAccount,
  capGasLimit,
  classifyTxError,
  exactEth,
  isAllowedMarketplace,
  isZeroAddress,
  minOutForSlippage,
  quoteExpired,
  receiptTimeoutError,
  toAmountMinMatchesSlippage,
} from "../lib/tx-errors.ts";
import { checkedContract, checkedRecipient } from "../lib/wallet/assets.ts";

const ZERO = "0x0000000000000000000000000000000000000000";
const A = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";

test("zero-address recipient/contract is rejected, others checksummed", () => {
  assert.throws(() => checkedRecipient(ZERO), /zero address.*burn/i);
  assert.throws(() => checkedRecipient("  " + ZERO + " "), /zero address/i);
  assert.throws(() => checkedContract(ZERO, "token contract"), /zero address/i);
  assert.throws(() => checkedRecipient("0x123"), /valid recipient/i);
  assert.equal(checkedRecipient(A.toLowerCase()), A);
  assert.equal(isZeroAddress(ZERO), true);
  assert.equal(isZeroAddress(A), false);
});

test("classifier: rejection, revert, network, timeout, insufficient", () => {
  assert.equal(classifyTxError({ code: 4001 }).kind, "rejected");
  assert.equal(classifyTxError({ code: "ACTION_REJECTED" }).kind, "rejected");
  assert.equal(classifyTxError({ info: { error: { code: 4001 } } }).kind, "rejected");
  assert.equal(classifyTxError({ code: "CALL_EXCEPTION", reason: "ERC721: invalid token" }).kind, "revert");
  assert.match(classifyTxError({ code: "CALL_EXCEPTION", reason: "nope" }).message, /nope/);
  assert.equal(classifyTxError(new Error("execution reverted")).kind, "revert");
  assert.equal(classifyTxError({ code: "NETWORK_ERROR" }).kind, "network");
  assert.equal(classifyTxError(new Error("failed to fetch")).kind, "network");
  assert.equal(classifyTxError({ code: "TIMEOUT" }).kind, "timeout");
  assert.equal(classifyTxError({ code: "INSUFFICIENT_FUNDS" }).kind, "insufficient");
  assert.equal(classifyTxError(new Error("Enter an amount greater than zero.")).kind, "validation");
});

test("receipt timeout is outcome-unknown and carries the hash", () => {
  const hash = "0x" + "ab".repeat(32);
  const classified = classifyTxError(receiptTimeoutError("Swap", hash));
  assert.equal(classified.kind, "receipt-timeout");
  assert.equal(classified.txHash, hash);
  assert.match(classified.message, /outcome unknown/i);
  assert.match(classified.message, /BaseScan/);
  // Legacy waitForReceipt wording also classifies as receipt-timeout.
  assert.equal(
    classifyTxError(new Error("Purchase was submitted but no receipt arrived within 180s.")).kind,
    "receipt-timeout"
  );
});

test("assertBaseAndAccount enforces 8453 and the expected account", () => {
  assert.doesNotThrow(() => assertBaseAndAccount(8453, A, A.toLowerCase()));
  assert.doesNotThrow(() => assertBaseAndAccount(8453n, A, A));
  assert.throws(() => assertBaseAndAccount(1, A, A), /not on Base/);
  assert.throws(() => assertBaseAndAccount(null, A, A), /not on Base/);
  assert.throws(() => assertBaseAndAccount(8453, A, ZERO), /account changed/);
  assert.throws(() => assertBaseAndAccount(8453, null, A), /account changed/);
});

test("exactEth never float-rounds", () => {
  assert.equal(exactEth(0n), "0");
  assert.equal(exactEth(1n), "0.000000000000000001");
  assert.equal(exactEth(1234567890123456789n), "1.234567890123456789");
  assert.equal(exactEth(10n ** 18n), "1");
  assert.equal(exactEth(-5n * 10n ** 17n), "-0.5");
});

test("slippage min-out and toAmountMin assertion", () => {
  assert.equal(minOutForSlippage(10_000n, 50), 9_950n); // 0.5%
  assert.equal(minOutForSlippage(3n, 50), 2n);
  assert.throws(() => minOutForSlippage(1n, 10_000));
  assert.equal(toAmountMinMatchesSlippage(10_000n, 9_950n, 50), true);
  assert.equal(toAmountMinMatchesSlippage(10_000n, 9_900n, 50), false); // no slack below the 0.5% floor (9_950)
  assert.equal(toAmountMinMatchesSlippage(10_000n, 9_000n, 50), false); // 10% below output at 0.5% slippage
  assert.equal(toAmountMinMatchesSlippage(10_000n, 10_001n, 50), false);
  assert.equal(toAmountMinMatchesSlippage(0n, 0n, 50), false);
});

test("gas limit is capped against the local estimate", () => {
  assert.deepEqual(capGasLimit(1_000_000n, 200_000n), { gasLimit: 300_000n, capped: true });
  assert.deepEqual(capGasLimit(250_000n, 200_000n), { gasLimit: 250_000n, capped: false });
  assert.deepEqual(capGasLimit(null, 200_000n), { gasLimit: 300_000n, capped: false });
  assert.deepEqual(capGasLimit(0n, 200_000n), { gasLimit: 300_000n, capped: false });
});

test("quote expiry and marketplace allowlist", () => {
  assert.equal(quoteExpired(1_000, 31_000), false);
  assert.equal(quoteExpired(1_000, 31_001), true);
  assert.equal(quoteExpired(0, 1_000), true);
  const config = { marketplace: A, legacyMarketplace: "0x0bbdc74bd7144a32f29196753fd7727995df8e3c" };
  assert.equal(isAllowedMarketplace(A.toLowerCase(), config), true);
  assert.equal(isAllowedMarketplace(config.legacyMarketplace, config), true);
  assert.equal(isAllowedMarketplace(ZERO, config), false);
  assert.equal(isAllowedMarketplace("0x4200000000000000000000000000000000000006", config), false);
  assert.equal(isAllowedMarketplace(null, config), false);
});
