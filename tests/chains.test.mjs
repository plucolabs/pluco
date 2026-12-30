import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BITCOIN_CHAIN_ID,
  BITCOIN_TOKEN_ADDRESS,
  CHAIN_LOGOS,
  CHAIN_NAMES,
  CHAIN_TOKENS,
  EVM_CHAINS,
  EVM_CHAIN_IDS,
  LIFI_DIAMOND,
  LIFI_PERMIT2,
  LIFI_PERMIT2_PROXY,
  ZERO_ADDRESS,
  addChainParams,
  chainKeyForId,
  chainTokens,
  evmChainById,
  evmChainByKey,
  explorerAddressUrl,
  explorerTxUrl,
  isCuratedToken,
  isSupportedEvmChainId,
  nativeTokenFor,
} from "../lib/chains.ts";
import {
  LIFI_EVM_CHAIN_IDS,
  approvalNeedsZeroFirst,
  isAllowlistedLifiRouterOnChain,
  isAllowlistedLifiSpenderOnChain,
  quoteSnapshotMatches,
} from "../lib/wallet/trader-safety.ts";
import {
  bitcoinWalletAddressFromUser,
  hasBitcoinWalletOnUser,
  shouldCreateBitcoinWallet,
} from "../lib/wallet/account-wallet.ts";

const BTC_ADDR = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";

test("one EVM wallet covers the seven supported EVM chains, Base first", () => {
  assert.deepEqual(EVM_CHAIN_IDS, [8453, 1, 42161, 10, 137, 56, 43114]);
  assert.equal(EVM_CHAINS[0].key, "base");
  assert.equal(new Set(EVM_CHAINS.map((c) => c.key)).size, EVM_CHAINS.length);
  assert.equal(new Set(EVM_CHAIN_IDS).size, EVM_CHAIN_IDS.length);
  for (const chain of EVM_CHAINS) {
    assert.ok(isSupportedEvmChainId(chain.chainId));
    assert.match(chain.explorer, /^https:\/\//);
    assert.ok(chain.rpcUrls.length > 0, chain.key + " needs RPC endpoints");
    assert.ok(chain.rpcUrls.every((url) => /^https:\/\//.test(url)), chain.key + " RPC urls must be https");
    assert.equal(chain.logo, CHAIN_LOGOS[chain.key]);
    assert.match(chain.logo, /^\/chains\/[a-z]+\.svg$/);
    assert.equal(chain.nativeDecimals, 18);
    assert.deepEqual(chain.lifi, { diamond: LIFI_DIAMOND, permit2: LIFI_PERMIT2, permit2Proxy: LIFI_PERMIT2_PROXY });
  }
  assert.equal(isSupportedEvmChainId(BITCOIN_CHAIN_ID), false);
  assert.equal(isSupportedEvmChainId(324), false);
  assert.equal(evmChainById(999), null);
  assert.equal(evmChainByKey("arbitrum").chainId, 42161);
  assert.equal(chainKeyForId(BITCOIN_CHAIN_ID), "bitcoin");
  assert.equal(chainKeyForId(324), null);
  assert.equal(CHAIN_NAMES.bitcoin, "Bitcoin");
});

test("Bitcoin is a separate wallet chain, not an EVM chain", () => {
  assert.equal(BITCOIN_CHAIN_ID, 20000000000001);
  assert.equal(BITCOIN_TOKEN_ADDRESS, "bitcoin");
  const btc = nativeTokenFor(BITCOIN_CHAIN_ID);
  assert.equal(btc?.symbol, "BTC");
  assert.equal(btc?.decimals, 8);
  assert.equal(btc?.address, "bitcoin");
  assert.equal(chainTokens(BITCOIN_CHAIN_ID).length, 1);
  assert.equal(chainTokens(999).length, 0);
});

test("curated tokens per chain are well-formed, verified and include the native token first", () => {
  for (const chain of EVM_CHAINS) {
    const tokens = chainTokens(chain.chainId);
    assert.ok(tokens.length >= 5, chain.key + " should have curated tokens");
    const native = tokens[0];
    assert.equal(native.address, ZERO_ADDRESS);
    assert.equal(native.symbol, chain.nativeSymbol);
    assert.equal(native.decimals, 18);
    assert.equal(native.verificationStatus, "verified");
    const seen = new Set();
    for (const token of tokens) {
      assert.equal(token.chainId, chain.chainId);
      assert.equal(token.verificationStatus, "verified");
      assert.ok(typeof token.logo === "string" && (token.logo.startsWith("/") || token.logo.startsWith("https://")), token.symbol + " logo");
      assert.ok(Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36);
      const key = token.address.toLowerCase();
      assert.ok(!seen.has(key), "duplicate token " + token.symbol + " on " + chain.name);
      seen.add(key);
      if (key !== ZERO_ADDRESS) assert.match(token.address, /^0x[0-9a-fA-F]{40}$/);
      assert.equal(isCuratedToken(chain.chainId, token.address), true);
    }
  }
  assert.equal(isCuratedToken(8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), true);
  assert.equal(isCuratedToken(8453, "0x1111111111111111111111111111111111111111"), false);
  assert.deepEqual(Object.keys(CHAIN_TOKENS).map(Number).sort((a, b) => a - b), [BITCOIN_CHAIN_ID, 1, 10, 56, 137, 8453, 42161, 43114].sort((a, b) => a - b));
});

test("explorer links and wallet_addEthereumChain params come from the chain", () => {
  assert.equal(explorerTxUrl(8453, "0xabc"), "https://basescan.org/tx/0xabc");
  assert.equal(explorerTxUrl(42161, "0xabc"), "https://arbiscan.io/tx/0xabc");
  assert.equal(explorerTxUrl(BITCOIN_CHAIN_ID, "txid"), "https://mempool.space/tx/txid");
  assert.equal(explorerAddressUrl(137, "0x1"), "https://polygonscan.com/address/0x1");
  assert.equal(explorerAddressUrl(BITCOIN_CHAIN_ID, BTC_ADDR), "https://mempool.space/address/" + BTC_ADDR);
  const params = addChainParams(evmChainByKey("polygon"));
  assert.equal(params.chainId, "0x89");
  assert.equal(params.nativeCurrency.symbol, "POL");
  assert.deepEqual(params.blockExplorerUrls, ["https://polygonscan.com"]);
});

test("LI.FI allowlist applies per supported chain, and rejects unknown chains or other routers", () => {
  for (const chainId of [8453, 1, 42161, 10, 137, 56, 43114]) {
    assert.equal(LIFI_EVM_CHAIN_IDS.has(chainId), true);
    assert.equal(isAllowlistedLifiRouterOnChain(chainId, LIFI_DIAMOND), true);
    assert.equal(isAllowlistedLifiSpenderOnChain(chainId, LIFI_PERMIT2), true);
    assert.equal(isAllowlistedLifiSpenderOnChain(chainId, LIFI_PERMIT2_PROXY), true);
    assert.equal(isAllowlistedLifiRouterOnChain(chainId, LIFI_PERMIT2), false);
    assert.equal(isAllowlistedLifiSpenderOnChain(chainId, "0x1111111111111111111111111111111111111111"), false);
  }
  assert.equal(isAllowlistedLifiRouterOnChain(324, LIFI_DIAMOND), false);
  assert.equal(isAllowlistedLifiSpenderOnChain(BITCOIN_CHAIN_ID, LIFI_DIAMOND), false);
  assert.equal(isAllowlistedLifiRouterOnChain(null, LIFI_DIAMOND), false);
});

test("USDT-style zero-first approvals apply per chain", () => {
  const arbUsdt = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
  assert.equal(approvalNeedsZeroFirst(arbUsdt, 5n, 10n, 42161), true);
  assert.equal(approvalNeedsZeroFirst(arbUsdt, 5n, 10n, 8453), false);
  assert.equal(approvalNeedsZeroFirst("0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", 5n, 10n), true);
});

test("quote snapshots also bind both chains", () => {
  const snapshot = {
    account: "0xAbC0000000000000000000000000000000000001",
    fromAddress: ZERO_ADDRESS,
    toAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    rawAmount: "1000",
    slippageBps: 50,
    acknowledgeUnverified: false,
    fromChainId: 8453,
    toChainId: 8453,
  };
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot }), true);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, toChainId: 42161 }), false);
  assert.equal(quoteSnapshotMatches(snapshot, { ...snapshot, fromChainId: 1 }), false);
  // Old snapshots without chain fields still compare equal.
  const { fromChainId: _f, toChainId: _t, ...legacy } = snapshot;
  assert.equal(quoteSnapshotMatches(snapshot, legacy), true);
});

test("Bitcoin wallet is found on the account and created silently once", () => {
  const linked = [
    { type: "wallet", address: "0x" + "a".repeat(40), chainType: "ethereum", walletClientType: "privy" },
    { type: "wallet", address: BTC_ADDR, chainType: "bitcoin-segwit", walletClientType: "privy" },
  ];
  assert.equal(bitcoinWalletAddressFromUser(linked), BTC_ADDR);
  assert.equal(hasBitcoinWalletOnUser(linked), true);
  assert.equal(bitcoinWalletAddressFromUser(linked.slice(0, 1)), null);
  assert.equal(bitcoinWalletAddressFromUser([{ type: "wallet", address: "junk", chainType: "bitcoin-segwit" }]), null);
  assert.equal(bitcoinWalletAddressFromUser(null), null);
  const base = { ready: true, authenticated: true, walletsReady: true, hasBitcoinOnUser: false, alreadyAttempted: false };
  assert.equal(shouldCreateBitcoinWallet(base), true);
  assert.equal(shouldCreateBitcoinWallet({ ...base, hasBitcoinOnUser: true }), false);
  assert.equal(shouldCreateBitcoinWallet({ ...base, alreadyAttempted: true }), false);
  assert.equal(shouldCreateBitcoinWallet({ ...base, authenticated: false }), false);
  assert.equal(shouldCreateBitcoinWallet({ ...base, walletsReady: false }), false);
});
