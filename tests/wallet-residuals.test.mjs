import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  blockedUploadContentReason,
  evaluateUploadQuota,
  UPLOAD_QUOTA,
  validateArtworkFile,
} from "../lib/artwork.ts";
import {
  formatPermit2Amount,
  mergeDiscoveredApprovals,
  parseDiscoveredApprovals,
  permit2ExpirationLabel,
  permit2SpendersFor,
} from "../lib/wallet/approvals.ts";
import { parseMempoolAddressStats } from "../lib/wallet/multichain.ts";
import {
  bitcoinAddressScript,
  planBitcoinSend,
} from "../lib/wallet/bitcoin.ts";
import {
  conflictingLock,
  outpointKey,
  parseUtxoLocks,
  UTXO_LOCK_TTL_MS,
} from "../lib/wallet/bitcoin-utxo-locks.ts";
import {
  activityStatusFromReceipt,
  parseWalletActivity,
  reconcilableActivity,
} from "../lib/wallet/activity.ts";

const NOW = 1_800_000_000_000;
const ADDR = "0x00000000000000000000000000000000000000aa";
const ADDR2 = "0x00000000000000000000000000000000000000bb";

// --- 1. Upload quota / moderation -------------------------------------------

test("upload quota enforces count, total bytes and daily limits", () => {
  assert.equal(evaluateUploadQuota([], { count: 2, bytes: 1024 }, NOW), null);
  const many = Array.from({ length: UPLOAD_QUOTA.maxObjects }, () => ({ size: 1, createdAt: NOW - 90_000_000 }));
  assert.match(evaluateUploadQuota(many, { count: 1, bytes: 1 }, NOW), /quota reached.*files/);
  const heavy = [{ size: UPLOAD_QUOTA.maxTotalBytes, createdAt: NOW - 90_000_000 }];
  assert.match(evaluateUploadQuota(heavy, { count: 1, bytes: 1 }, NOW), /quota reached.*MB/);
  const daily = Array.from({ length: UPLOAD_QUOTA.maxObjectsPerDay }, () => ({ size: 1, createdAt: NOW - 1000 }));
  assert.match(evaluateUploadQuota(daily, { count: 1, bytes: 1 }, NOW), /Daily upload limit/);
  const dailyBytes = [{ size: UPLOAD_QUOTA.maxBytesPerDay, createdAt: NOW - 1000 }];
  assert.match(evaluateUploadQuota(dailyBytes, { count: 1, bytes: 1 }, NOW), /Daily upload limit/);
  // Old uploads do not count against the daily window.
  const old = Array.from({ length: UPLOAD_QUOTA.maxObjectsPerDay }, () => ({ size: 1, createdAt: NOW - 90_000_000 }));
  assert.equal(evaluateUploadQuota(old, { count: 1, bytes: 1 }, NOW), null);
});

test("moderation blocks executable and script-bearing magic bytes", () => {
  const enc = (text) => new TextEncoder().encode(text);
  assert.match(blockedUploadContentReason(Uint8Array.from([0x4d, 0x5a, 0x90, 0])), /Windows executable/);
  assert.match(blockedUploadContentReason(Uint8Array.from([0x7f, 0x45, 0x4c, 0x46])), /ELF/);
  assert.match(blockedUploadContentReason(enc("#!/bin/sh\nrm -rf /")), /shebang/);
  assert.match(blockedUploadContentReason(enc('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), /SVG containing script/);
  assert.match(blockedUploadContentReason(enc("<svg onload=alert(1)>")), /SVG/);
  assert.match(blockedUploadContentReason(enc("<!DOCTYPE html><html><script>x</script>")), /HTML\/script/);
  assert.match(blockedUploadContentReason(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0])), /archive/);
  // Real image headers pass; a renamed executable declared as PNG is blocked.
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(blockedUploadContentReason(png), null);
  assert.equal(validateArtworkFile({ type: "image/png", size: 100 }, png), null);
  assert.match(
    validateArtworkFile({ type: "image/png", size: 100 }, Uint8Array.from([0x4d, 0x5a, 1, 2])),
    /blocked by upload moderation/,
  );
  assert.match(
    validateArtworkFile({ type: "image/gif", size: 100 }, enc("GIF89a<script>alert(1)</script>")),
    /blocked by upload moderation/,
  );
});

test("quota/moderation migration is present, unapplied and in sync", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261231000100_upload_quota_moderation.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /NOT APPLIED/);
  assert.match(sql, /pluco_upload_quota_ok/);
  assert.match(sql, /pluco_upload_moderation/);
  assert.match(sql, /count\(\*\) < 500/);
  assert.equal(UPLOAD_QUOTA.maxObjects, 500);
  const storage = readFileSync(new URL("../lib/artwork-storage.ts", import.meta.url), "utf8");
  assert.match(storage, /assertUploadQuota/);
  assert.match(storage, /evaluateUploadQuota/);
});

// --- 2. Discovered approvals + Permit2 ---------------------------------------

test("discovered approvals persist active pairs, prune zero, keep unknown", () => {
  const empty = { tokens: [], nfts: [], permit2: [] };
  const tokenRow = {
    chainId: 8453, tokenAddress: ADDR, symbol: "USDC", decimals: 6,
    spender: ADDR2, spenderLabel: "Permit2", allowance: 100n,
  };
  const merged = mergeDiscoveredApprovals(empty, {
    tokens: [tokenRow],
    nfts: [{ collection: ADDR, collectionName: "Alpha", operator: ADDR2, operatorLabel: "Market", approved: true }],
    permit2: [{
      chainId: 8453, tokenAddress: ADDR, symbol: "USDC", decimals: 6,
      permit2: ADDR2, spender: ADDR, spenderLabel: "Diamond",
      amount: 5n, expiration: 0, nonce: 1,
    }],
  }, NOW);
  assert.equal(merged.tokens.length, 1);
  assert.equal(merged.nfts.length, 1);
  assert.equal(merged.permit2.length, 1);
  assert.equal(merged.tokens[0].discoveredAt, NOW);
  // Unknown read keeps the entry; zero read prunes it.
  const kept = mergeDiscoveredApprovals(merged, { tokens: [{ ...tokenRow, allowance: null }] }, NOW + 1);
  assert.equal(kept.tokens.length, 1);
  const pruned = mergeDiscoveredApprovals(merged, {
    tokens: [{ ...tokenRow, allowance: 0n }],
    nfts: [{ collection: ADDR, collectionName: "Alpha", operator: ADDR2, operatorLabel: "Market", approved: false }],
    permit2: [{
      chainId: 8453, tokenAddress: ADDR, symbol: "USDC", decimals: 6,
      permit2: ADDR2, spender: ADDR, spenderLabel: "Diamond",
      amount: 0n, expiration: 0, nonce: 2,
    }],
  }, NOW + 2);
  assert.deepEqual(pruned, { tokens: [], nfts: [], permit2: [] });
  // Persisted shape round-trips and rejects junk.
  assert.deepEqual(parseDiscoveredApprovals(JSON.parse(JSON.stringify(merged))), merged);
  assert.deepEqual(parseDiscoveredApprovals({ tokens: [{ chainId: "x" }], nfts: "no" }),
    { tokens: [], nfts: [], permit2: [] });
});

test("permit2 spenders, amount and expiration formatting", () => {
  const spenders = permit2SpendersFor(8453);
  assert.equal(spenders.length, 2);
  assert.ok(spenders.every((row) => /^0x[0-9a-fA-F]{40}$/.test(row.address)));
  assert.deepEqual(permit2SpendersFor(999999), []);
  assert.equal(formatPermit2Amount((1n << 160n) - 1n, 6, "USDC"), "Unlimited USDC");
  assert.equal(formatPermit2Amount(1_500_000n, 6, "USDC"), "1.5 USDC");
  assert.equal(permit2ExpirationLabel(null), "expiration unknown");
  assert.equal(permit2ExpirationLabel(0), "no expiration set");
  assert.match(permit2ExpirationLabel(1_000, 2_000), /expired/);
  assert.match(permit2ExpirationLabel(9_999_999_999, 2_000), /expires/);
  const approvals = readFileSync(new URL("../lib/wallet/approvals.ts", import.meta.url), "utf8");
  assert.match(approvals, /function allowance\(address owner, address token, address spender\)/);
  assert.match(approvals, /revokePermit2Allowance/);
  assert.match(approvals, /pluco\.discovered-approvals\.v1\./);
});

// --- 3. BTC pending balance + UTXO locking -----------------------------------

test("mempool pending balance is parsed alongside confirmed", () => {
  const stats = parseMempoolAddressStats({
    chain_stats: { funded_txo_sum: 200_000, spent_txo_sum: 50_000, tx_count: 3 },
    mempool_stats: { funded_txo_sum: 10_000, spent_txo_sum: 30_000, tx_count: 1 },
  });
  assert.equal(stats.balanceSats, 150_000n);
  assert.equal(stats.pendingSats, -20_000n);
  assert.equal(stats.pendingTxCount, 1);
  assert.equal(stats.totalBalanceSats, 130_000n);
  const noMempool = parseMempoolAddressStats({
    chain_stats: { funded_txo_sum: 5, spent_txo_sum: 0, tx_count: 1 },
  });
  assert.equal(noMempool.pendingSats, null);
  assert.equal(noMempool.totalBalanceSats, 5n);
});

test("utxo locks parse, expire and conflict", () => {
  const txid = "a".repeat(64);
  const locks = parseUtxoLocks([
    { outpoint: txid + ":1", spentBy: "b".repeat(64), lockedAt: NOW },
    { outpoint: "junk", lockedAt: NOW },
    { outpoint: "c".repeat(64) + ":0", lockedAt: NOW - UTXO_LOCK_TTL_MS - 1 },
  ], NOW);
  assert.equal(locks.length, 1);
  assert.equal(outpointKey(txid.toUpperCase(), 1), txid + ":1");
  assert.equal(conflictingLock(locks, [{ txid, vout: 1 }])?.outpoint, txid + ":1");
  assert.equal(conflictingLock(locks, [{ txid, vout: 2 }]), null);
});

test("send planner never spends locked UTXOs", () => {
  const recipient = bitcoinAddressScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
  const change = bitcoinAddressScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  const lockedTxid = "d".repeat(64);
  const utxos = [
    { txid: lockedTxid, vout: 0, value: 100_000n, confirmed: true },
    { txid: "e".repeat(64), vout: 1, value: 60_000n, confirmed: true },
  ];
  const plan = planBitcoinSend({
    utxos, recipientScript: recipient, changeScript: change,
    amountSats: 50_000n, feeRate: 1,
    lockedOutpoints: new Set([lockedTxid + ":0"]),
  });
  assert.deepEqual(plan.tx.inputs.map((input) => input.txid), ["e".repeat(64)]);
  assert.throws(() => planBitcoinSend({
    utxos, recipientScript: recipient, changeScript: change,
    amountSats: 50_000n, feeRate: 1,
    lockedOutpoints: new Set([lockedTxid + ":0", "e".repeat(64) + ":1"]),
  }), /locked/);
});

// --- 4. Activity recording + reconciliation ----------------------------------

test("activity kinds cover every flow and pending rows reconcile", () => {
  const rows = parseWalletActivity([
    { id: "1", kind: "mint", status: "pending", label: "Mint", chainId: 8453, txHash: "0x1", at: 3 },
    { id: "2", kind: "launch", status: "unknown", label: "Launch", chainId: 8453, txHash: "0x2", at: 2 },
    { id: "3", kind: "buy", status: "confirmed", label: "Buy", chainId: 8453, txHash: "0x3", at: 1 },
    { id: "4", kind: "offer", status: "pending", label: "Offer", chainId: 8453, txHash: "0x4", at: 4 },
    { id: "5", kind: "claim", status: "pending", label: "Claim", chainId: 8453, txHash: "0x5", at: 5 },
    { id: "6", kind: "list", status: "pending", label: "List", chainId: 8453, txHash: "0x6", at: 6 },
  ]);
  assert.equal(rows.length, 6);
  assert.deepEqual(reconcilableActivity(rows).map((row) => row.id).sort(), ["1", "2", "4", "5", "6"]);
  assert.equal(activityStatusFromReceipt(null), null);
  assert.equal(activityStatusFromReceipt({ status: 1 }), "confirmed");
  assert.equal(activityStatusFromReceipt({ status: 0 }), "failed");
  assert.equal(activityStatusFromReceipt({ status: null }), null);
});

test("every submission flow records activity; reconciliation polls all sources", () => {
  const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  for (const path of [
    "app/mint/page.tsx", "app/launch/page.tsx", "app/sell/page.tsx",
    "components/market/item-detail.tsx", "components/marketing/live-listings.tsx",
    "components/market/listing-manager.tsx", "components/market/offer-panel.tsx",
    "components/creator/creator-claim-form.tsx", "components/creator/creator-claim-history.tsx",
    "components/creator/creator-studio.tsx",
  ]) {
    assert.match(read(path), /trackWalletActivity\(account,/, path);
  }
  const activity = read("components/account/wallet-activity.tsx");
  assert.match(activity, /getTransactionReceipt/);
  assert.match(activity, /fetchBitcoinTxConfirmed/);
  assert.match(activity, /fetchLifiStatus/);
  assert.match(activity, /reconcilableActivity/);
});
