/**
 * PLUCOStorefrontV2 integration, built on @plucolabs/pluco-sdk (vendored
 * from plucolabs/pluco-sdk as vendor/plucolabs-pluco-sdk-0.1.0.tgz).
 *
 * The storefront contract is not deployed yet: public/config.json carries no
 * `storefront` address, so no page calls this module. It is the one place the
 * app turns a voucher draft into the SDK's voucher, hashes it, builds the
 * EIP-712 payload a creator signs, and reads storefront state through the SDK
 * client once an address is configured. `tests/storefront.test.mjs` exercises
 * every export.
 */
import { createPublicClient, http, type Address, type Account, type Chain, type Hex, type Transport, type WalletClient } from "viem";
import { base } from "viem/chains";
import {
  createStorefront,
  hashVoucher,
  validateVoucher,
  voucherTypedData,
  type StorefrontClient,
  type Voucher,
} from "@plucolabs/pluco-sdk";
import type { ChainConfig } from "@plucolabs/pluco-types";

/** A voucher draft as a form or caller supplies it; numbers or decimal strings are accepted. */
export type VoucherDraft = {
  creator: string;
  rangeStart: bigint | number | string;
  rangeEnd: bigint | number | string;
  price: bigint | number | string;
  expiresAt: bigint | number | string;
  nonce: bigint | number | string;
  buyer: string;
};

/** The configured PLUCOStorefrontV2 address, or null while none is set. */
export function storefrontAddress(config: Pick<ChainConfig, "storefront">): Address | null {
  const value = (config.storefront ?? "").trim();
  return /^0x[0-9a-fA-F]{40}$/.test(value) && value.toLowerCase() !== "0x0000000000000000000000000000000000000000"
    ? (value as Address)
    : null;
}

/** Normalize a draft to the SDK's voucher and validate it with the storefront's own rules. */
export function prepareVoucher(draft: VoucherDraft): Voucher {
  const voucher: Voucher = {
    creator: draft.creator as Address,
    rangeStart: BigInt(draft.rangeStart),
    rangeEnd: BigInt(draft.rangeEnd),
    price: BigInt(draft.price),
    expiresAt: BigInt(draft.expiresAt),
    nonce: BigInt(draft.nonce),
    buyer: draft.buyer as Address,
  };
  validateVoucher(voucher);
  return voucher;
}

/** Voucher hash as PLUCOStorefrontV2 computes it; the id used to redeem or invalidate it. */
export function voucherId(draft: VoucherDraft): Hex {
  return hashVoucher(prepareVoucher(draft));
}

/** EIP-712 typed data a creator signs to issue the voucher. */
export function voucherPayload(draft: VoucherDraft, chainId: number, storefront: Address) {
  return voucherTypedData(prepareVoucher(draft), chainId, storefront);
}

/** viem public client for Base reads. */
export function storefrontPublicClient(rpcUrl: string) {
  return createPublicClient({ chain: base, transport: http(rpcUrl) });
}

/** SDK client bound to a deployed storefront address. */
export function storefrontClient(
  publicClient: Parameters<typeof createStorefront>[0],
  walletClient: WalletClient<Transport, Chain | undefined, Account>,
  storefront: Address
): StorefrontClient {
  return createStorefront(publicClient, walletClient, storefront);
}

/** A voucher's onchain state: its hash, whether it was used or invalidated, and its reserved range id. */
export async function readVoucherStatus(
  client: StorefrontClient,
  draft: VoucherDraft
): Promise<{ hash: Hex; used: boolean; invalidated: boolean; rangeId: bigint }> {
  const hash = voucherId(draft);
  const [used, invalidated, rangeId] = await Promise.all([
    client.isVoucherUsed(hash),
    client.isVoucherInvalidated(hash),
    client.getVoucherRange(hash),
  ]);
  return { hash, used, invalidated, rangeId };
}

/** Storefront facts the app would show: the EIP-712 domain separator and one account's withdrawable credits. */
export async function readStorefrontState(
  client: StorefrontClient,
  account: Address
): Promise<{ domainSeparator: Hex; credits: bigint }> {
  const [domainSeparator, credits] = await Promise.all([client.domainSeparator(), client.getCredits(account)]);
  return { domainSeparator, credits };
}
