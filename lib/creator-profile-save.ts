/**
 * Studio Save-profile guards: never hand ethers a null/invalid
 * address or URI (that surfaces as the cryptic
 * `invalid BytesLike value (argument="value", value=null)`).
 * Validate first, fail with a human message, send nothing.
 */

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function profileSaveIssue(input: {
  collectionAddress: unknown;
  registryAddress: unknown;
  uri: unknown;
}): string | null {
  if (typeof input.collectionAddress !== "string" || !ADDRESS.test(input.collectionAddress)) {
    return "This collection's address could not be read, so the profile cannot be saved onchain. Refresh Studio and try again — nothing was sent.";
  }
  if (typeof input.registryAddress !== "string" || !ADDRESS.test(input.registryAddress)) {
    return "The PLUCO registry address is not configured, so the profile cannot be saved onchain. Nothing was sent.";
  }
  if (typeof input.uri !== "string" || !input.uri.trim()) {
    return "The published profile link came back empty, so there is nothing to save onchain. Try Save profile again — nothing was sent.";
  }
  return null;
}

/** Map raw ethers/wallet errors to plain language for Studio notices. */
export function humanTxError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  if (/BytesLike|INVALID_ARGUMENT|invalid address|invalid value for Contract target/i.test(message)) {
    return "A wallet or collection address was missing or invalid, so nothing was sent. Reconnect the owner wallet, refresh Studio, and try again.";
  }
  if (/insufficient funds/i.test(message)) {
    return "Not enough ETH on Base for gas. Fund the owner wallet with a little Base ETH and try again — nothing was sent.";
  }
  if (/user rejected|denied|4001/i.test(message)) {
    return "Transaction cancelled in wallet. Nothing was sent.";
  }
  return message || fallback;
}
