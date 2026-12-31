import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bitcoinWalletFromUser, hasBitcoinWalletOnUser } from "../lib/wallet/account-wallet.ts";
import { freshUnlinkRow, summarizeLinkedAccounts } from "../lib/wallet/linked-accounts.ts";
import { UNKNOWN_SEND_CHECKED, unknownSendLock } from "../lib/wallet/activity.ts";
import { BITCOIN_REVIEW_TTL_MS, bitcoinFeeDrifted, bitcoinReviewExpired } from "../lib/wallet/bitcoin.ts";
import { quoteSnapshotMatches } from "../lib/wallet/trader-safety.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const ADDR = "0x" + "a".repeat(40);
const ADDR2 = "0x" + "b".repeat(40);
const SEGWIT = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
const TAPROOT = "bc1p" + "q".repeat(58);

// 1. wallet-send picker lock + persisted unknown lock
test("wallet-send asset select disabled while busy/review/unknown; unknown persists via activity", () => {
  const source = read("components/account/wallet-send.tsx");
  assert.match(source, /disabled=\{pickerLocked\}/);
  assert.match(source, /const pickerLocked = busy \|\| Boolean\(review\) \|\| Boolean\(unknownOutcome\)/);
  assert.match(source, /unknownSendLock\(loadWalletActivity\(account\)\)/);
  assert.match(source, /settlement: UNKNOWN_SEND_CHECKED/);
  const btc = read("components/account/bitcoin-send.tsx");
  assert.match(btc, /onLockChange/);
  const swap = read("components/market/multi-chain-token-market.tsx");
  assert.match(swap, /disabled=\{busy \|\| Boolean\(unknownOutcome\)\}/);
  assert.match(swap, /if \(busy \|\| unknownOutcome\) return;/);
});

test("unknownSendLock: newest unchecked unknown send only", () => {
  const rows = [
    { id: "1", kind: "send", status: "unknown", label: "s", chainId: 8453, txHash: "0x1", at: 3, settlement: UNKNOWN_SEND_CHECKED },
    { id: "2", kind: "swap", status: "unknown", label: "s", chainId: 8453, txHash: "0x2", at: 2 },
    { id: "3", kind: "send", status: "unknown", label: "s", chainId: 1, txHash: "0x3", at: 1 },
    { id: "4", kind: "send", status: "confirmed", label: "s", chainId: 1, txHash: "0x4", at: 4 },
  ];
  assert.equal(unknownSendLock(rows).txHash, "0x3");
  assert.equal(unknownSendLock(rows.slice(0, 2)), null);
  assert.equal(unknownSendLock([]), null);
});

// 2. bitcoin-segwit preferred; taproot-only not a spendable receive wallet
test("bitcoinWalletFromUser prefers segwit, taproot-only returns null", () => {
  const taproot = { type: "wallet", address: TAPROOT, chainType: "bitcoin-taproot" };
  const segwit = { type: "wallet", address: SEGWIT, chainType: "bitcoin-segwit" };
  assert.equal(bitcoinWalletFromUser([taproot, segwit]).address, SEGWIT);
  assert.equal(bitcoinWalletFromUser([segwit, taproot]).address, SEGWIT);
  assert.equal(bitcoinWalletFromUser([taproot]), null);
  assert.equal(hasBitcoinWalletOnUser([taproot]), false);
  // SegWit record with a non-P2WPKH address is not spendable here either.
  assert.equal(bitcoinWalletFromUser([{ type: "wallet", address: TAPROOT, chainType: "bitcoin-segwit" }]), null);
});

// 3. unlink recompute live + bitcoin/embedded fail-closed
test("linked accounts: bitcoin-* and unknown-client wallets can never unlink", () => {
  const rows = summarizeLinkedAccounts([
    { type: "email", address: "user@example.com" },
    { type: "google_oauth", subject: "sub-1", email: "user@gmail.com" },
    { type: "wallet", address: SEGWIT, chainType: "bitcoin-segwit", walletClientType: "metamask" },
    { type: "wallet", address: TAPROOT, chain_type: "bitcoin-taproot", wallet_client_type: "coinbase" },
    { type: "wallet", address: ADDR, chainType: "ethereum" },
    { type: "wallet", address: ADDR2, chainType: "ethereum", walletClientType: "metamask" },
  ]);
  const wallets = rows.filter((row) => row.kind === "wallet");
  assert.equal(wallets.find((row) => row.id === SEGWIT).canUnlink, false);
  assert.equal(wallets.find((row) => row.id === TAPROOT).canUnlink, false);
  assert.equal(wallets.find((row) => row.id === ADDR).canUnlink, false);
  assert.equal(wallets.find((row) => row.id === ADDR2).canUnlink, true);
});

test("freshUnlinkRow recomputes against live accounts, ignoring stale canUnlink", () => {
  const email = { type: "email", address: "user@example.com" };
  const google = { type: "google_oauth", subject: "sub-1", email: "user@gmail.com" };
  const stale = summarizeLinkedAccounts([email, google]).find((row) => row.kind === "email");
  assert.equal(stale.canUnlink, true);
  // Google was unlinked since: email is now the last method.
  const fresh = freshUnlinkRow([email], stale);
  assert.equal(fresh.row, null);
  assert.match(fresh.blockedReason, /last|another sign-in/);
  assert.equal(freshUnlinkRow([email, google], stale).row.id, "user@example.com");
  assert.equal(freshUnlinkRow([], stale).row, null);
  const bridge = read("components/account/privy-bridge.tsx");
  assert.match(bridge, /freshUnlinkRow\(linkedAccountsRef\.current, row\)/);
  assert.ok(!/if \(!row\.canUnlink\)/.test(bridge));
});

// 4. signOut expected-address guard + account-gate passes it
test("wallet-session signOut is bound to the disconnected address", () => {
  const source = read("lib/wallet-session.ts");
  assert.match(source, /signOutWalletSupabaseSession\(expectedAddress\?: string \| null\)/);
  assert.match(source, /if \(expected && link && link\.address !== expected\) return;/);
  assert.match(source, /sessionWallet !== expected/);
  assert.equal(source.match(/auth\.signOut\(\{ scope: "local" \}\)/g).length, 3);
  const gate = read("components/account/account-gate.tsx");
  assert.match(gate, /signOutWalletSupabaseSession\(disconnected\)/);
});

// 5. bitcoin-send review TTL + fee recheck at sign
test("bitcoin review expires and fee drift blocks signing", () => {
  const now = 1_800_000_000_000;
  assert.equal(bitcoinReviewExpired(now, now + BITCOIN_REVIEW_TTL_MS), false);
  assert.equal(bitcoinReviewExpired(now, now + BITCOIN_REVIEW_TTL_MS + 1), true);
  assert.equal(bitcoinReviewExpired(0, now), true);
  assert.equal(bitcoinFeeDrifted(10, 12), false);
  assert.equal(bitcoinFeeDrifted(10, 13), true);
  assert.equal(bitcoinFeeDrifted(10, 6), false);
  assert.equal(bitcoinFeeDrifted(10, 4), true);
  assert.equal(bitcoinFeeDrifted(10, 0), true);
  assert.equal(bitcoinFeeDrifted(10, Number.NaN), true);
  const source = read("components/account/bitcoin-send.tsx");
  assert.match(source, /bitcoinReviewExpired\(review\.reviewedAt, Date\.now\(\)\)/);
  assert.match(source, /bitcoinFeeDrifted\(review\.plan\.feeRate, liveRates\[review\.speed\]\)/);
  assert.match(source, /reviewedAt: Date\.now\(\), speed/);
});

// 6. approvals scan bound to account
test("approvals-manager binds scan rows to the scanned account", () => {
  const source = read("components/account/approvals-manager.tsx");
  assert.match(source, /account: scannedAccount/);
  assert.match(source, /boundScan\.state === "ready"/);
  assert.match(source, /scan\.account\.toLowerCase\(\) !== account\.toLowerCase\(\)/);
  assert.ok(!/activeTokens = scan\.state/.test(source));
});

// 7. LI.FI fee snapshot + config retry
test("quote snapshot binds the LI.FI fee gate; quote retries config", () => {
  const base = {
    account: ADDR, fromAddress: ADDR, toAddress: ADDR2, rawAmount: "1",
    slippageBps: 50, acknowledgeUnverified: false, fromChainId: 8453, toChainId: 8453,
    lifiFeeEnabled: true,
  };
  assert.equal(quoteSnapshotMatches(base, { ...base }), true);
  assert.equal(quoteSnapshotMatches(base, { ...base, lifiFeeEnabled: false }), false);
  const { lifiFeeEnabled: _omit, ...legacy } = base;
  assert.equal(quoteSnapshotMatches(legacy, { ...legacy }), true);
  assert.equal(quoteSnapshotMatches(base, legacy), false);
  const swap = read("components/market/multi-chain-token-market.tsx");
  assert.match(swap, /loadChainConfig\(\{ retry: true \}\)/);
  assert.match(swap, /lifiFeeEnabled,\n    \};/);
  assert.match(swap, /lifiFeeEnabled: lifiFeeEnabled === true/);
});
