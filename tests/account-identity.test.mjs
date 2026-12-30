import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildSiweMessage,
  isValidWalletAddress,
  normalizeWalletAddress,
  nonceFromBytes,
  parseWalletLink,
  serializeWalletLink,
  walletIdentityAddress,
  walletLinkMatches,
} from "../lib/account-identity.ts";

const WALLET = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const WALLET_LOWER = WALLET.toLowerCase();
const UID = "6b1f3a52-3f6e-4a1e-9a43-2f6f2a1c9d10";

test("a wallet address is the account key: valid, lowercase, burn address rejected", () => {
  assert.equal(isValidWalletAddress(WALLET), true);
  assert.equal(normalizeWalletAddress(WALLET), WALLET_LOWER);
  assert.equal(isValidWalletAddress("0x0000000000000000000000000000000000000000"), false);
  assert.equal(isValidWalletAddress("0x1234"), false);
  assert.equal(isValidWalletAddress("not-an-address"), false);
  assert.equal(isValidWalletAddress(null), false);
  assert.equal(normalizeWalletAddress("0x0000000000000000000000000000000000000000"), null);
});

test("nonce is alphanumeric and at least 8 characters", () => {
  const nonce = nonceFromBytes(new Uint8Array(16).fill(7));
  assert.ok(nonce.length >= 8);
  assert.match(nonce, /^[A-Za-z0-9]{8,}$/);
  assert.throws(() => nonceFromBytes(new Uint8Array(4)), /8 random bytes/);
});

test("SIWE message follows EIP-4361 and carries the wallet as the account", () => {
  const issuedAt = "2026-12-30T13:30:00.000Z";
  const message = buildSiweMessage({
    domain: "pluco.vectolith.workers.dev",
    address: WALLET,
    statement: "Sign in to PLUCO. One account for collecting and creating.",
    uri: "https://pluco.vectolith.workers.dev",
    chainId: 8453,
    nonce: "Abc12345xyz",
    issuedAt,
    expirationTime: "2026-12-30T13:40:00.000Z",
  });
  const lines = message.split("\n");
  assert.equal(lines[0], "pluco.vectolith.workers.dev wants you to sign in with your Ethereum account:");
  assert.equal(lines[1], WALLET);
  assert.equal(lines[2], "");
  assert.equal(lines[3], "Sign in to PLUCO. One account for collecting and creating.");
  assert.equal(lines[4], "");
  assert.ok(lines.includes("URI: https://pluco.vectolith.workers.dev"));
  assert.ok(lines.includes("Version: 1"));
  assert.ok(lines.includes("Chain ID: 8453"));
  assert.ok(lines.includes("Nonce: Abc12345xyz"));
  assert.ok(lines.includes("Issued At: " + issuedAt));
  assert.ok(lines.includes("Expiration Time: 2026-12-30T13:40:00.000Z"));

  // Statement is optional: no stray blank statement paragraph.
  const bare = buildSiweMessage({
    domain: "pluco.vectolith.workers.dev",
    address: WALLET,
    uri: "https://pluco.vectolith.workers.dev",
    chainId: 8453,
    nonce: "Abc12345xyz",
    issuedAt,
  });
  assert.equal(bare.split("\n")[2], "");
  assert.equal(bare.split("\n")[3], "URI: https://pluco.vectolith.workers.dev");
});

test("SIWE message rejects junk domain, address, origin, chain, nonce and times", () => {
  const base = {
    domain: "pluco.vectolith.workers.dev",
    address: WALLET,
    uri: "https://pluco.vectolith.workers.dev",
    chainId: 8453,
    nonce: "Abc12345xyz",
    issuedAt: "2026-12-30T13:30:00.000Z",
  };
  assert.throws(() => buildSiweMessage({ ...base, domain: "https://evil.example/x" }));
  assert.throws(() => buildSiweMessage({ ...base, address: "0x0000000000000000000000000000000000000000" }));
  assert.throws(() => buildSiweMessage({ ...base, uri: "http://pluco.example" }));
  assert.throws(() => buildSiweMessage({ ...base, uri: "https://user:pw@pluco.example" }));
  assert.throws(() => buildSiweMessage({ ...base, chainId: 0 }));
  assert.throws(() => buildSiweMessage({ ...base, nonce: "short" }));
  assert.throws(() => buildSiweMessage({ ...base, issuedAt: "not a date" }));
  assert.throws(() => buildSiweMessage({ ...base, expirationTime: "soon" }));
  // Localhost is allowed for development; public http is not.
  assert.doesNotThrow(() => buildSiweMessage({ ...base, domain: "localhost:3000", uri: "http://localhost:3000" }));
});

test("the stored wallet-account link only matches the same wallet and Supabase user", () => {
  const link = parseWalletLink(serializeWalletLink({ address: WALLET, userId: UID }));
  assert.deepEqual(link, { address: WALLET_LOWER, userId: UID });
  assert.equal(walletLinkMatches(link, WALLET, UID), true);
  assert.equal(walletLinkMatches(link, WALLET.toLowerCase(), UID), true);
  assert.equal(walletLinkMatches(link, "0x" + "1".repeat(40), UID), false);
  assert.equal(walletLinkMatches(link, WALLET, "another-user"), false);
  assert.equal(walletLinkMatches(null, WALLET, UID), false);
  assert.equal(parseWalletLink("junk"), null);
  assert.equal(parseWalletLink(JSON.stringify({ address: "nope", userId: UID })), null);
  assert.equal(parseWalletLink(JSON.stringify({ address: WALLET, userId: "../escape" })), null);
});

test("the Supabase web3 identity's address is the wallet account", () => {
  assert.equal(
    walletIdentityAddress([
      { provider: "email", identity_data: { email: "a@b.c" } },
      { provider: "web3", identity_data: { address: WALLET, chain: "ethereum" } },
    ]),
    WALLET_LOWER,
  );
  assert.equal(walletIdentityAddress([{ provider: "email", identity_data: { address: WALLET } }]), null);
  assert.equal(walletIdentityAddress([{ provider: "web3", identity_data: { address: "junk" } }]), null);
  assert.equal(walletIdentityAddress(null), null);
});

test("the real Supabase web3 identity shape resolves to the wallet (custom_claims)", () => {
  // Shape verified live against Supabase Auth 2026-12-30: the address is
  // nested under identity_data.custom_claims, sub/id are web3:ethereum:0x…
  const identity = {
    identity_id: "925fce3d-215d-47b5-ae6c-2bb75b6f8521",
    id: `web3:ethereum:${WALLET}`,
    user_id: UID,
    provider: "web3",
    identity_data: {
      custom_claims: {
        address: WALLET,
        chain: "ethereum",
        domain: "pluco.vectolith.workers.dev",
        network: "8453",
        statement: "Sign in to PLUCO to upload artwork.",
      },
      email_verified: false,
      phone_verified: false,
      sub: `web3:ethereum:${WALLET}`,
    },
  };
  assert.equal(walletIdentityAddress([identity]), WALLET_LOWER);
  // sub/id alone still bind the session to the same wallet.
  const subOnly = { ...identity, identity_data: { sub: `web3:ethereum:${WALLET}` } };
  assert.equal(walletIdentityAddress([subOnly]), WALLET_LOWER);
  const idOnly = { id: `web3:ethereum:${WALLET}`, provider: "web3", identity_data: {} };
  assert.equal(walletIdentityAddress([idOnly]), WALLET_LOWER);
  // A different wallet in custom_claims never matches this one.
  const other = {
    ...identity,
    id: `web3:ethereum:0x${"1".repeat(40)}`,
    identity_data: {
      custom_claims: { address: `0x${"1".repeat(40)}` },
      sub: `web3:ethereum:0x${"1".repeat(40)}`,
    },
  };
  assert.notEqual(walletIdentityAddress([other]), WALLET_LOWER);
  // Non-ethereum web3 subjects are not EVM wallet accounts here.
  assert.equal(
    walletIdentityAddress([{ provider: "web3", identity_data: { sub: "web3:solana:abc" } }]),
    null,
  );
});

test("storage writes are limited to wallet accounts (no separate creator login path)", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/20261230000100_pluco_wallet_account.sql", import.meta.url),
    "utf8",
  );
  const mirror = readFileSync(new URL("../supabase/pluco-wallet-account.sql", import.meta.url), "utf8");
  assert.equal(migration, mirror, "the manual setup file mirrors the migration");
  assert.match(migration, /create or replace function public\.pluco_is_wallet_account\(\)/);
  assert.match(migration, /i\.provider = 'web3'/);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/);
  assert.match(migration, /revoke all on function public\.pluco_is_wallet_account\(\) from public/);
  assert.match(migration, /grant execute on function public\.pluco_is_wallet_account\(\) to authenticated/);
  // Every write policy on the artwork bucket requires both the caller's own
  // uid folder and a wallet account.
  for (const policy of ["upload", "replace", "delete"]) {
    const pattern = new RegExp(
      `create policy "PLUCO users ${policy} their own artwork"[\\s\\S]*?public\\.pluco_is_wallet_account\\(\\)`,
    );
    assert.match(migration, pattern, `${policy} policy must require a wallet account`);
  }
  assert.match(migration, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)::text\)/);
});

test("supabase fallback URL is the real project host (typo made uploads Load failed)", () => {
  const source = readFileSync(new URL("../lib/supabase.ts", import.meta.url), "utf8");
  assert.match(source, /https:\/\/yoobqiijmwgfwxfxftsl\.supabase\.co/);
  assert.doesNotMatch(source, /yoobqiijmwgfgwxfxftsl/);
});

test("bitcoin balance retries across Esplora sources and never surfaces a raw abort", () => {
  const source = readFileSync(new URL("../lib/wallet/multichain.ts", import.meta.url), "utf8");
  assert.match(source, /BITCOIN_BALANCE_SOURCES = \[BITCOIN_EXPLORER, "https:\/\/blockstream\.info"\]/);
  assert.match(source, /Could not read the Bitcoin balance right now\. Tap Refresh to try again\./);
  assert.doesNotMatch(source, /signal: signal \?\? AbortSignal\.timeout/);
});
