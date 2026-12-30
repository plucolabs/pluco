import assert from "node:assert/strict";
import { test } from "node:test";
import {
  prepareVoucher,
  readStorefrontState,
  readVoucherStatus,
  storefrontAddress,
  storefrontClient,
  voucherId,
  voucherPayload,
} from "../lib/storefront.ts";

const CREATOR = "0x1111111111111111111111111111111111111111";
const STOREFRONT = "0x2222222222222222222222222222222222222222";
const ACCOUNT = "0x3333333333333333333333333333333333333333";
const ZERO = "0x0000000000000000000000000000000000000000";

const draft = {
  creator: CREATOR,
  rangeStart: 1,
  rangeEnd: 3,
  price: "100000000000000000",
  expiresAt: 2000000000,
  nonce: 7,
  buyer: ZERO,
};

function fakePublic(reads) {
  const calls = [];
  return {
    calls,
    async readContract(request) {
      calls.push(request);
      const handler = reads[request.functionName];
      if (!handler) throw new Error("unexpected read " + request.functionName);
      return handler(request);
    },
  };
}

function fakeWallet() {
  const sent = [];
  return {
    sent,
    account: { address: ACCOUNT },
    chain: { id: 8453 },
    async sendTransaction(tx) {
      sent.push(tx);
      return "0x" + "ab".repeat(32);
    },
  };
}

test("storefrontAddress only accepts a real non-zero address from config", () => {
  assert.equal(storefrontAddress({ storefront: STOREFRONT }), STOREFRONT);
  assert.equal(storefrontAddress({}), null);
  assert.equal(storefrontAddress({ storefront: "" }), null);
  assert.equal(storefrontAddress({ storefront: "0x1234" }), null);
  assert.equal(storefrontAddress({ storefront: ZERO }), null);
});

test("prepareVoucher normalizes a draft and enforces the storefront rules", () => {
  const voucher = prepareVoucher(draft);
  assert.equal(voucher.rangeStart, 1n);
  assert.equal(voucher.price, 100000000000000000n);
  assert.equal(voucher.expiresAt, 2000000000n);
  assert.throws(() => prepareVoucher({ ...draft, price: 0 }), /price must be greater than zero/);
  assert.throws(() => prepareVoucher({ ...draft, rangeEnd: 0 }), /rangeEnd must be greater than or equal/);
  assert.throws(() => prepareVoucher({ ...draft, creator: "0xnope" }), /creator address/);
});

test("voucherId is a stable 32-byte hash that changes with the voucher", () => {
  const id = voucherId(draft);
  assert.match(id, /^0x[0-9a-f]{64}$/);
  assert.equal(voucherId({ ...draft, rangeStart: "1" }), id);
  assert.notEqual(voucherId({ ...draft, nonce: 8 }), id);
  assert.notEqual(voucherId({ ...draft, price: "100000000000000001" }), id);
});

test("voucherPayload is the EIP-712 voucher a creator signs", () => {
  const payload = voucherPayload(draft, 8453, STOREFRONT);
  assert.equal(payload.primaryType, "Voucher");
  assert.deepEqual(payload.domain, {
    name: "PLUCOStorefrontV2",
    version: "1",
    chainId: 8453,
    verifyingContract: STOREFRONT,
  });
  assert.deepEqual(payload.types.Voucher.map((field) => field.name), [
    "creator",
    "rangeStart",
    "rangeEnd",
    "price",
    "expiresAt",
    "nonce",
    "buyer",
  ]);
  assert.equal(payload.message.creator, CREATOR);
  assert.equal(payload.message.price, 100000000000000000n);
  assert.equal(payload.message.buyer, ZERO);
});

test("storefrontClient reads voucher and account state through the SDK", async () => {
  const publicClient = fakePublic({
    usedVouchers: () => false,
    invalidatedVouchers: () => false,
    voucherRange: () => 0n,
    domainSeparator: () => "0x" + "cd".repeat(32),
    credits: () => 123n,
    ranges: () => ["0x" + "ee".repeat(32), CREATOR, ZERO, 1n, 3n, 100n, 2000000000n],
    royaltyInfo: () => [CREATOR, 5n],
  });
  const client = storefrontClient(publicClient, fakeWallet(), STOREFRONT);
  assert.equal(client.address, STOREFRONT);

  const status = await readVoucherStatus(client, draft);
  assert.equal(status.hash, voucherId(draft));
  assert.equal(status.used, false);
  assert.equal(status.invalidated, false);
  assert.equal(status.rangeId, 0n);

  const state = await readStorefrontState(client, ACCOUNT);
  assert.equal(state.domainSeparator, "0x" + "cd".repeat(32));
  assert.equal(state.credits, 123n);

  const range = await client.getRange(1n);
  assert.deepEqual(range, {
    voucherHash: "0x" + "ee".repeat(32),
    creator: CREATOR,
    buyer: ZERO,
    start: 1n,
    end: 3n,
    price: 100n,
    expiresAt: 2000000000n,
  });
  assert.deepEqual(await client.royaltyInfo(1n, 100n), { receiver: CREATOR, royaltyAmount: 5n });
  assert.ok(publicClient.calls.some((call) => call.functionName === "usedVouchers" && call.address === STOREFRONT));
});

test("storefrontClient encodes calldata and sends storefront writes", async () => {
  const wallet = fakeWallet();
  const client = storefrontClient(fakePublic({}), wallet, STOREFRONT);

  const prepared = client.prepareMintOnPurchase({ rangeId: 1n, tokenId: 2n, tokenURI: "ipfs://piece-2", value: 100n });
  assert.match(prepared.data, /^0x[0-9a-f]+$/);
  assert.equal(prepared.value, 100n);
  assert.throws(
    () => client.prepareMintOnPurchase({ rangeId: 1n, tokenId: 2n, tokenURI: "", value: 100n }),
    /Invalid tokenURI: must not be empty/
  );

  const reserveData = client.prepareReserve(prepareVoucher(draft), "0x" + "11".repeat(65));
  assert.match(reserveData, /^0x[0-9a-f]+$/);
  assert.notEqual(reserveData, prepared.data);

  const result = await client.mintOnPurchase({ rangeId: 1n, tokenId: 2n, tokenURI: "ipfs://piece-2", value: 100n });
  assert.equal(result.hash, "0x" + "ab".repeat(32));
  assert.equal(wallet.sent.length, 1);
  assert.equal(wallet.sent[0].to, STOREFRONT);
  assert.equal(wallet.sent[0].value, 100n);
  assert.equal(wallet.sent[0].data, prepared.data);

  assert.throws(() => storefrontClient(fakePublic({}), wallet, "0xnope"), /Invalid storefront address/);
});
