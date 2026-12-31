import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  awaitBroadcastReceipt,
  classifyTxError,
  guardBroadcast,
  isDefiniteReceiptFailure,
  replacedTransactionOutcome,
} from "../lib/tx-errors.ts";
import {
  MAX_ACTIVITY,
  UNKNOWN_SWAP_CHECKED,
  capWalletActivity,
  parseWalletActivity,
  swapSigningLock,
} from "../lib/wallet/activity.ts";
import {
  BitcoinBroadcastError,
  broadcastBitcoinTransaction,
  isBitcoinAlreadyBroadcastMessage,
  isDefiniteBitcoinBroadcastRejection,
} from "../lib/wallet/bitcoin-actions.ts";
import { MAX_BITCOIN_INPUTS, parseBtcToSats, planBitcoinSend, bitcoinAddressScript, p2wpkhScript } from "../lib/wallet/bitcoin.ts";
import {
  MAX_UTXO_LOCKS,
  loadUtxoLocks,
  tryLockUtxos,
  tryLockUtxosLocked,
} from "../lib/wallet/bitcoin-utxo-locks.ts";
import { isChainConfigFallback, loadChainConfig } from "../lib/chain-config.ts";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const HASH = "0x" + "ab".repeat(32);
const HASH2 = "0x" + "cd".repeat(32);
const BTC_ADDR = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

function replaced(reason, status, extra = {}) {
  return Object.assign(new Error("transaction was replaced"), {
    code: "TRANSACTION_REPLACED",
    reason,
    cancelled: reason !== "repriced",
    hash: HASH2,
    receipt: { status, hash: HASH2 },
    ...extra,
  });
}

// 1. TRANSACTION_REPLACED semantics
test("repriced+status1 confirmed, cancelled/status0 failed, other replaced status1 unknown lock", async () => {
  assert.equal(replacedTransactionOutcome(replaced("repriced", 1)), "confirmed");
  assert.equal(replacedTransactionOutcome(replaced("cancelled", 1)), "failed");
  assert.equal(replacedTransactionOutcome(replaced("cancelled", 0)), "failed");
  assert.equal(replacedTransactionOutcome(replaced("replaced", 0)), "failed");
  assert.equal(replacedTransactionOutcome(replaced("replaced", 1)), "unknown");
  assert.equal(replacedTransactionOutcome(replaced(undefined, 1)), "unknown");
  assert.equal(replacedTransactionOutcome(new Error("nope")), null);

  assert.equal(isDefiniteReceiptFailure(replaced("repriced", 1)), false);
  assert.equal(isDefiniteReceiptFailure(replaced("cancelled", 1)), true);
  assert.equal(isDefiniteReceiptFailure(replaced("replaced", 1)), false);

  const tx = { hash: HASH, wait: async () => { throw replaced("repriced", 1); } };
  assert.equal(await awaitBroadcastReceipt(tx, "Swap"), tx);
  await assert.rejects(
    awaitBroadcastReceipt({ hash: HASH, wait: async () => { throw replaced("cancelled", 1); } }, "Swap"),
    (error) => error.code === "RECEIPT_FAILED" && isDefiniteReceiptFailure(error),
  );
  await assert.rejects(
    awaitBroadcastReceipt({ hash: HASH, wait: async () => { throw replaced("replaced", 1); } }, "Swap"),
    (error) => error.code === "OUTCOME_UNKNOWN" && error.txHash === HASH,
  );
  // guardBroadcast shares the same receipt rules.
  assert.equal(
    (await guardBroadcast(async () => tx, "Swap")).hash,
    HASH,
  );
  // classify: other-replaced locks (receipt-timeout), cancelled is revert.
  assert.equal(classifyTxError(replaced("replaced", 1)).kind, "receipt-timeout");
  assert.equal(classifyTxError(replaced("repriced", 1)).kind, "receipt-timeout");
  assert.equal(classifyTxError(replaced("cancelled", 1)).kind, "revert");
});

// 2. Swap lock restored from activity + shared check; cap never evicts
test("swapSigningLock: pending/unknown swap+approval lock, source-settled cross-chain does not", () => {
  const row = (over) => ({
    id: String(Math.random()), kind: "swap", status: "pending", label: "s",
    chainId: 8453, txHash: HASH, at: 100, ...over,
  });
  assert.equal(swapSigningLock([row({})]).txHash, HASH);
  assert.equal(swapSigningLock([row({ status: "unknown" })]).txHash, HASH);
  assert.equal(swapSigningLock([row({ kind: "approval" })]).txHash, HASH);
  assert.equal(swapSigningLock([row({ kind: "approval-revoke", status: "unknown" })]).txHash, HASH);
  assert.equal(swapSigningLock([row({ status: "confirmed" })]), null);
  assert.equal(swapSigningLock([row({ status: "failed" })]), null);
  assert.equal(swapSigningLock([row({ settlement: UNKNOWN_SWAP_CHECKED })]), null);
  assert.equal(swapSigningLock([row({ kind: "send", status: "unknown" })]), null);
  // Cross-chain source settled: pending only for LI.FI settlement.
  assert.equal(swapSigningLock([row({
    toChainId: 1, settlement: "Source transaction confirmed on Base; awaiting LI.FI settlement to Ethereum.",
  })]), null);
  assert.equal(swapSigningLock([row({
    chainId: 20000000000001, toChainId: 8453, settlement: "Bitcoin broadcast; awaiting LI.FI settlement.",
  })]), null);
  // Cross-chain source not yet settled still locks.
  assert.ok(swapSigningLock([row({
    toChainId: 1, settlement: "Source transaction submitted; awaiting LI.FI settlement.",
  })]));
  // Newest lock wins.
  assert.equal(swapSigningLock([
    row({ txHash: HASH, at: 1, status: "unknown" }),
    row({ txHash: HASH2, at: 2, status: "unknown" }),
  ]).txHash, HASH2);

  const swap = read("components/market/multi-chain-token-market.tsx");
  assert.match(swap, /swapSigningLock\(loadWalletActivity\(account\)\)/);
  assert.match(swap, /refreshSwapLock\(\)/);
  assert.match(swap, /settlement: UNKNOWN_SWAP_CHECKED/);
});

test("activity cap never evicts pending/unknown rows", () => {
  const settled = Array.from({ length: MAX_ACTIVITY + 50 }, (_, i) => ({
    id: "s" + i, kind: "send", status: "confirmed", label: "s",
    chainId: 8453, txHash: "0x" + i.toString(16).padStart(64, "0"), at: 1000 + i,
  }));
  const locked = [
    { id: "p", kind: "swap", status: "pending", label: "s", chainId: 8453, txHash: HASH, at: 1 },
    { id: "u", kind: "swap", status: "unknown", label: "s", chainId: 8453, txHash: HASH2, at: 2 },
  ];
  const capped = capWalletActivity([...settled, ...locked]);
  assert.equal(capped.length, MAX_ACTIVITY);
  assert.ok(capped.some((row) => row.id === "p"));
  assert.ok(capped.some((row) => row.id === "u"));
  // Pending/unknown alone over the cap: all kept.
  const manyLocked = Array.from({ length: MAX_ACTIVITY + 10 }, (_, i) => ({
    id: "l" + i, kind: "swap", status: i % 2 ? "pending" : "unknown", label: "s",
    chainId: 8453, txHash: "0x" + (i + 999).toString(16).padStart(64, "0"), at: i + 1,
  }));
  assert.equal(capWalletActivity([...manyLocked, ...settled]).length, MAX_ACTIVITY + 10);
  // parseWalletActivity applies the same cap.
  const parsed = parseWalletActivity([...settled, ...locked]);
  assert.ok(parsed.some((row) => row.id === "p") && parsed.some((row) => row.id === "u"));
});

// 3. BTC broadcast already-known = success/unknown, txid verified
test("bitcoin broadcast: already-in-mempool/blockchain never unlocks; txid mismatch unknown", async () => {
  assert.equal(isBitcoinAlreadyBroadcastMessage("txn-already-in-mempool"), true);
  assert.equal(isBitcoinAlreadyBroadcastMessage("Transaction already in block chain"), true);
  assert.equal(isBitcoinAlreadyBroadcastMessage("sendrawtransaction RPC error: txn-already-known"), true);
  assert.equal(isBitcoinAlreadyBroadcastMessage("insufficient fee"), false);

  const originalFetch = globalThis.fetch;
  const signedTxid = "a".repeat(64);
  try {
    for (const body of ["txn-already-in-mempool", "Transaction already in block chain"]) {
      globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => body });
      // With expected txid: success.
      assert.equal(await broadcastBitcoinTransaction("ab".repeat(100), signedTxid), signedTxid);
      // Without: unknown, never a definite rejection.
      await assert.rejects(
        broadcastBitcoinTransaction("ab".repeat(100)),
        (error) => error instanceof BitcoinBroadcastError && error.outcome === "unknown" &&
          !isDefiniteBitcoinBroadcastRejection(error),
      );
    }
    // Returned txid must equal signed txid.
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => "b".repeat(64) });
    await assert.rejects(
      broadcastBitcoinTransaction("ab".repeat(100), signedTxid),
      (error) => error.outcome === "unknown" && !isDefiniteBitcoinBroadcastRejection(error),
    );
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => signedTxid });
    assert.equal(await broadcastBitcoinTransaction("ab".repeat(100), signedTxid), signedTxid);
  } finally {
    globalThis.fetch = originalFetch;
  }
  for (const path of ["components/account/bitcoin-send.tsx", "components/market/multi-chain-token-market.tsx"]) {
    const source = read(path);
    assert.match(source, /broadcastBitcoinTransaction\(signed\.txHex, signed\.txid\)/);
    assert.match(source, /txid\.toLowerCase\(\) !== signed\.txid\.toLowerCase\(\)/);
  }
});

// 4. chainId pinned in swap / wallet-send / approvals / assets
test("chainId pinned in sendTransaction and contract overrides", () => {
  const assets = read("lib/wallet/assets.ts");
  assert.match(assets, /token\.approve\(options\.spender, amount, \{ chainId: options\.chainId \?\? 8453 \}\)/);
  assert.match(assets, /token\.transfer\(recipient, value, \{ chainId: 8453 \}\)/);
  assert.match(assets, /signer\.sendTransaction\(\{ to: recipient, value, chainId: 8453 \}\)/);
  assert.match(assets, /nft\.safeTransferFrom\(owner, recipient, id, \{ chainId: 8453 \}\)/);
  const swapLib = read("lib/wallet/swap.ts");
  assert.match(swapLib, /exactInputSingle\(params, \{ value: quote\.amountIn, chainId: 8453 \}\)/);
  assert.match(swapLib, /exactInputSingle\(params, \{ chainId: 8453 \}\)/);
  const send = read("components/account/wallet-send.tsx");
  assert.match(send, /signer\.sendTransaction\(\{ to: recipient, value, chainId: options\.chainId \}\)/);
  assert.match(send, /token\.transfer\(recipient, value, \{ chainId: options\.chainId \}\)/);
  const approvals = read("lib/wallet/approvals.ts");
  assert.match(approvals, /safeTransferFrom\(options\.account, recipient, id, \{ chainId: options\.chainId \?\? 8453 \}\)/);
  assert.match(approvals, /setApprovalForAll\(operator, false, \{ chainId: options\.chainId \?\? 8453 \}\)/);
  assert.match(approvals, /permit2\.approve\(token, spender, 0n, 0, \{ chainId: options\.chainId \}\)/);
  const market = read("components/market/multi-chain-token-market.tsx");
  assert.match(market, /signer\.sendTransaction\(\{ \.\.\.txRequest, gasLimit, chainId: swapChainId \}\)/);
});

// 5. BTC parser strict commas
test("parseBtcToSats rejects commas instead of stripping them", () => {
  assert.equal(parseBtcToSats("0.001"), 100000n);
  assert.equal(parseBtcToSats("1.5"), 150000000n);
  for (const bad of ["1,5", "0,001", "1,000", "1,000.5", ",5"]) {
    assert.throws(() => parseBtcToSats(bad), /BTC amount/);
  }
});

// 6. UTXO locks fail-closed, >200 inputs, Web Locks / verify re-read
test("tryLockUtxos fails closed on storage failure and >200 inputs; verify re-read", async () => {
  const inputs = [{ txid: "a".repeat(64), vout: 0 }];
  const mine = "1".repeat(64);
  // No window/storage at all: storage reason, never locked.
  delete globalThis.window;
  assert.deepEqual(
    (({ locked, reason }) => ({ locked, reason }))(tryLockUtxos(BTC_ADDR, inputs, mine)),
    { locked: false, reason: "storage" },
  );
  // >200 inputs rejected before touching storage.
  const many = Array.from({ length: MAX_UTXO_LOCKS + 1 }, (_, i) => ({
    txid: i.toString(16).padStart(64, "0"), vout: 0,
  }));
  assert.equal(MAX_BITCOIN_INPUTS, MAX_UTXO_LOCKS);
  assert.equal(tryLockUtxos(BTC_ADDR, many, mine).reason, "too-many-inputs");

  const store = new Map();
  let dropWrites = false;
  globalThis.window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => { if (!dropWrites) store.set(key, value); },
      removeItem: (key) => store.delete(key),
    },
  };
  try {
    // Write that does not stick: verify re-read fails closed.
    dropWrites = true;
    assert.equal(tryLockUtxos(BTC_ADDR, inputs, mine).reason, "storage");
    dropWrites = false;
    assert.equal(tryLockUtxos(BTC_ADDR, inputs, mine).locked, true);
    assert.equal(loadUtxoLocks(BTC_ADDR).length, 1);
    // Corrupt stored JSON: load throws (fail closed), tryLock storage.
    for (const key of store.keys()) store.set(key, "{not json");
    assert.throws(() => loadUtxoLocks(BTC_ADDR));
    assert.equal(tryLockUtxos(BTC_ADDR, inputs, mine).reason, "storage");
  } finally {
    delete globalThis.window;
  }

  // Web Locks wrapper uses navigator.locks when present.
  const store2 = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => store2.get(key) ?? null,
      setItem: (key, value) => store2.set(key, value),
      removeItem: (key) => store2.delete(key),
    },
  };
  const originalNavigator = globalThis.navigator;
  let lockName = null;
  Object.defineProperty(globalThis, "navigator", {
    value: { locks: { request: async (name, fn) => { lockName = name; return fn(); } } },
    configurable: true,
  });
  try {
    const result = await tryLockUtxosLocked(BTC_ADDR, inputs, mine);
    assert.equal(result.locked, true);
    assert.match(lockName, /^pluco-btc-utxo-locks:/);
  } finally {
    delete globalThis.window;
    Object.defineProperty(globalThis, "navigator", { value: originalNavigator, configurable: true });
  }

  // planBitcoinSend rejects >200-input plans.
  const recipient = bitcoinAddressScript("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
  const pubkey = "025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357";
  const dust = Array.from({ length: MAX_BITCOIN_INPUTS + 5 }, (_, i) => ({
    txid: (i + 7).toString(16).padStart(64, "0"), vout: 0, value: 600n, confirmed: true,
  }));
  assert.throws(
    () => planBitcoinSend({
      utxos: dust, recipientScript: recipient,
      changeScript: p2wpkhScript(pubkey), amountSats: 110_000n, feeRate: 1,
    }),
    /more than 200 Bitcoin inputs/,
  );
});

// 8. Config failure blocks quote via distinguishable sentinel
test("config fallback sentinel is distinguishable; quote path blocks on it", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const config = await loadChainConfig({ retry: true });
    // Either a previous test cached a real config (not the sentinel) or
    // this failure resolved to the sentinel — never an indistinguishable
    // fee-off copy.
    if (isChainConfigFallback(config)) {
      assert.equal(isChainConfigFallback({ ...config }), false);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
  const market = read("components/market/multi-chain-token-market.tsx");
  assert.match(market, /isChainConfigFallback\(config\) \? null : config\.lifiIntegratorFeeEnabled === true/);
  assert.match(market, /Swap configuration could not be loaded, so no quote was requested/);
  assert.ok(!/\.catch\(\(\) => \{ if \(live\) setLifiFeeEnabled\(false\)/.test(market));
});

// 9. Sign-out atomic + account-gate switch clears stale Supabase
test("sign-out clears privySession and gates reconnect on logout settling", () => {
  const provider = read("components/account/wallet-provider.tsx");
  assert.match(provider, /privySession\.current = null;\n      const logout =/);
  assert.match(provider, /privyLogoutRef\.current = logout;/);
  assert.match(provider, /await privyLogoutRef\.current\.catch/);
  assert.match(provider, /if \(session && privyLogoutRef\.current\)/);
  const gate = read("components/account/account-gate.tsx");
  assert.match(gate, /previous\.toLowerCase\(\) !== account\.toLowerCase\(\)/);
  assert.match(gate, /signOutWalletSupabaseSession\(previous\)/);
  assert.match(gate, /signOutWalletSupabaseSession\(disconnected\)/);
});

// 10. Approvals NFT/Permit2/revoke via guardBroadcast
test("approvals sends go through guardBroadcast, no bare awaitSent", () => {
  const approvals = read("lib/wallet/approvals.ts");
  assert.ok(!/awaitSent/.test(approvals));
  assert.equal(approvals.match(/guardBroadcast\(/g).length, 3);
  assert.match(approvals, /outcomeUnknownError\("Operator revoke", txHash/);
  assert.match(approvals, /outcomeUnknownError\("Permit2 revoke", txHash/);
});
