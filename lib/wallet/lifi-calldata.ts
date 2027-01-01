/**
 * Structural validation of LI.FI EVM transaction calldata.
 *
 * The quote's `transactionRequest.data` is provider-supplied bytes the
 * wallet is asked to sign. Destination/value/spender allowlists live in
 * trader-safety; this module checks the bytes themselves, which were
 * previously accepted on a bare hex regex (odd-length hex, a 1-byte
 * payload, or an ERC-20 `approve` selector aimed at the diamond all
 * passed). A genuine LI.FI diamond call is an ABI-encoded facet call:
 * at least a 4-byte selector plus arguments, even-length hex, and never
 * a token-approval/transfer selector — approvals are a separate,
 * exact-amount transaction this app builds itself, so a quote whose
 * router calldata *is* an approve/transferFrom/setApprovalForAll/permit
 * is not a swap route and must never be signed.
 *
 * Pure and dependency-free for direct unit tests.
 */

/** Upper bound on router calldata. Real LI.FI routes are a few KB;
 * 64 KiB leaves generous headroom while rejecting absurd payloads that
 * would only serve to hide a second payload or exhaust the wallet UI. */
export const MAX_LIFI_CALLDATA_BYTES = 64 * 1024;

/**
 * Selectors that must never be the top-level call to the LI.FI diamond:
 * ERC-20/721 approvals and transfers, and Permit2/ERC-2612 permits.
 * Signing one of these as "the swap" would grant or move tokens outside
 * the exact-amount approval flow.
 */
export const FORBIDDEN_ROUTER_SELECTORS: Readonly<Record<string, string>> = {
  "0x095ea7b3": "approve(address,uint256)",
  "0xa9059cbb": "transfer(address,uint256)",
  "0x23b872dd": "transferFrom(address,address,uint256)",
  "0xa22cb465": "setApprovalForAll(address,bool)",
  "0x42842e0e": "safeTransferFrom(address,address,uint256)",
  "0xb88d4fde": "safeTransferFrom(address,address,uint256,bytes)",
  "0xd505accf": "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
  "0x2b67b570": "permit(address,(address,uint160,uint48),uint256,bytes)",
  "0x87517c45": "approve(address,address,uint160,uint48)",
};

export type LifiCalldataVerdict =
  | { ok: true; selector: string; byteLength: number }
  | { ok: false; reason: string };

/** Validate provider calldata structurally. Never throws. */
export function validateLifiCalldata(data: unknown): LifiCalldataVerdict {
  if (typeof data !== "string") return { ok: false, reason: "calldata is not a string" };
  if (!/^0x[0-9a-fA-F]+$/.test(data)) return { ok: false, reason: "calldata is not 0x-prefixed hex" };
  const hex = data.slice(2);
  if (hex.length % 2 !== 0) return { ok: false, reason: "calldata has odd-length hex" };
  const byteLength = hex.length / 2;
  if (byteLength < 4) return { ok: false, reason: "calldata is shorter than a function selector" };
  if (byteLength > MAX_LIFI_CALLDATA_BYTES) {
    return { ok: false, reason: "calldata exceeds " + MAX_LIFI_CALLDATA_BYTES + " bytes" };
  }
  const selector = ("0x" + hex.slice(0, 8)).toLowerCase();
  if (selector === "0x00000000") return { ok: false, reason: "calldata has a zero selector" };
  const forbidden = FORBIDDEN_ROUTER_SELECTORS[selector];
  if (forbidden) {
    return { ok: false, reason: "calldata is a token " + forbidden + " call, not a swap route" };
  }
  // ABI-encoded calls are selector + whole 32-byte words, except routes
  // carrying packed/dynamic tails — LI.FI facet calls are standard ABI,
  // so a non-word-aligned tail means truncated or hand-crafted bytes.
  if ((byteLength - 4) % 32 !== 0) {
    return { ok: false, reason: "calldata arguments are not ABI word-aligned" };
  }
  return { ok: true, selector, byteLength };
}

export function isValidLifiCalldata(data: unknown): boolean {
  return validateLifiCalldata(data).ok;
}
