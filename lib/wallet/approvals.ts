/**
 * Approvals manager reads and guarded NFT transfer.
 *
 * Scan scope (stated honestly in the UI): known spenders only — the
 * verified LI.FI diamond / Permit2 / Permit2 proxy on each supported
 * chain, plus the PLUCO marketplace (and legacy marketplace) on Base —
 * against the curated tokens on that chain (plus any custom tokens the
 * user imported there), read in one Multicall3 batch per chain. NFT
 * operator approvals are checked for PLUCO-registered collections
 * against the marketplace operators. This is not a scan of every
 * possible spender; unknown spenders cannot be enumerated onchain.
 *
 * Revokes go through the existing guarded revokeAllowance
 * (simulation, false-return check, gas check, allowance re-read).
 * NFT operator revoke and NFT send simulate first, re-assert
 * chain/account immediately before signing, and await the receipt;
 * a receipt timeout is outcome-unknown, never "failed".
 */

import { Contract, Interface, formatUnits, getAddress, type Signer } from "ethers";
import { chainTokens, evmChainById, ZERO_ADDRESS } from "../chains.ts";
import { getChainProvider } from "../rpc.ts";
import { receiptTimeoutError } from "../tx-errors.ts";
import { assertGasAffordable, checkedContract, checkedRecipient } from "./assets.ts";
import type { CustomToken } from "./custom-tokens.ts";

const MULTICALL_ABI = new Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);
const ERC20_ALLOWANCE_ABI = new Interface([
  "function allowance(address owner, address spender) view returns (uint256)",
]);
const ERC721_OPERATOR_ABI = new Interface([
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
]);

export type KnownSpender = {
  address: string;
  label: string;
};

export type TokenApproval = {
  chainId: number;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  spender: string;
  spenderLabel: string;
  /** Raw allowance; null when that read failed (unknown, not zero). */
  allowance: bigint | null;
};

export type NftOperatorApproval = {
  collection: string;
  collectionName: string;
  operator: string;
  operatorLabel: string;
  /** null when the read failed (unknown). */
  approved: boolean | null;
};

/** Known spenders for a chain: LI.FI contracts everywhere, marketplace on Base. */
export function knownSpendersFor(
  chainId: number,
  marketplace?: { marketplace?: string; legacyMarketplace?: string; unifiedMarketplace?: string },
): KnownSpender[] {
  const chain = evmChainById(chainId);
  if (!chain) return [];
  const spenders: KnownSpender[] = [
    { address: chain.lifi.diamond, label: "LI.FI diamond (swap router)" },
    { address: chain.lifi.permit2, label: "Permit2" },
    { address: chain.lifi.permit2Proxy, label: "LI.FI Permit2 proxy" },
  ];
  if (chainId === 8453) {
    if (marketplace?.marketplace) {
      spenders.push({ address: marketplace.marketplace, label: "PLUCO marketplace" });
    }
    if (marketplace?.legacyMarketplace &&
        marketplace.legacyMarketplace.toLowerCase() !== marketplace.marketplace?.toLowerCase()) {
      spenders.push({ address: marketplace.legacyMarketplace, label: "PLUCO legacy marketplace" });
    }
    if (marketplace?.unifiedMarketplace &&
        marketplace.unifiedMarketplace.toLowerCase() !== marketplace.marketplace?.toLowerCase()) {
      spenders.push({ address: marketplace.unifiedMarketplace, label: "PLUCO unified marketplace" });
    }
  }
  const seen = new Set<string>();
  return spenders.filter((spender) => {
    const key = spender.address.toLowerCase();
    if (!/^0x[0-9a-fA-F]{40}$/.test(spender.address) || key === ZERO_ADDRESS.toLowerCase()) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type ApprovalScanToken = { address: string; symbol: string; decimals: number };

/** Tokens scanned on a chain: curated ERC-20s plus the user's imports there. */
export function approvalScanTokens(chainId: number, custom: CustomToken[] = []): ApprovalScanToken[] {
  const seen = new Set<string>();
  const out: ApprovalScanToken[] = [];
  const push = (token: ApprovalScanToken) => {
    const key = token.address.toLowerCase();
    if (key === ZERO_ADDRESS.toLowerCase() || seen.has(key)) return;
    seen.add(key);
    out.push(token);
  };
  for (const token of chainTokens(chainId)) push(token);
  for (const token of custom) {
    if (token.chainId === chainId) push(token);
  }
  return out;
}

/**
 * Allowance scan for one chain in a single Multicall3 batch. Throws
 * only when the whole batch cannot be read; individual failures come
 * back as null (unknown).
 */
export async function scanTokenApprovals(
  owner: string,
  chainId: number,
  marketplace?: { marketplace?: string; legacyMarketplace?: string; unifiedMarketplace?: string },
  custom: CustomToken[] = [],
): Promise<TokenApproval[]> {
  const chain = evmChainById(chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(chainId) + ").");
  const tokens = approvalScanTokens(chainId, custom);
  const spenders = knownSpendersFor(chainId, marketplace);
  if (!tokens.length || !spenders.length) return [];
  const plan: Array<{ token: ApprovalScanToken; spender: KnownSpender }> = [];
  for (const token of tokens) {
    for (const spender of spenders) plan.push({ token, spender });
  }
  const provider = getChainProvider(chainId);
  const multicall = new Contract(chain.multicallAddress, MULTICALL_ABI, provider);
  const calls = plan.map(({ token, spender }) => ({
    target: token.address,
    allowFailure: true,
    callData: ERC20_ALLOWANCE_ABI.encodeFunctionData("allowance", [owner, spender.address]),
  }));
  const rows = (await multicall.aggregate3(calls)) as [boolean, string][];
  return plan.map(({ token, spender }, index) => {
    const row = rows[index];
    let allowance: bigint | null = null;
    if (row && row[0] && row[1] !== "0x") {
      try {
        const [value] = ERC20_ALLOWANCE_ABI.decodeFunctionResult("allowance", row[1]);
        allowance = BigInt(value as bigint);
      } catch {
        allowance = null;
      }
    }
    return {
      chainId,
      tokenAddress: token.address,
      symbol: token.symbol,
      decimals: token.decimals,
      spender: spender.address,
      spenderLabel: spender.label,
      allowance,
    };
  });
}

/** NFT operator approvals for registered collections vs marketplace operators (Base). */
export async function scanNftOperatorApprovals(
  owner: string,
  collections: Array<{ address: string; name: string }>,
  operators: KnownSpender[],
  cap = 48,
): Promise<NftOperatorApproval[]> {
  const bounded = collections.slice(0, cap);
  if (!bounded.length || !operators.length) return [];
  const chain = evmChainById(8453);
  if (!chain) return [];
  const plan: Array<{ collection: { address: string; name: string }; operator: KnownSpender }> = [];
  for (const collection of bounded) {
    for (const operator of operators) plan.push({ collection, operator });
  }
  const provider = getChainProvider(8453);
  const multicall = new Contract(chain.multicallAddress, MULTICALL_ABI, provider);
  const calls = plan.map(({ collection, operator }) => ({
    target: collection.address,
    allowFailure: true,
    callData: ERC721_OPERATOR_ABI.encodeFunctionData("isApprovedForAll", [owner, operator.address]),
  }));
  const rows = (await multicall.aggregate3(calls)) as [boolean, string][];
  return plan.map(({ collection, operator }, index) => {
    const row = rows[index];
    let approved: boolean | null = null;
    if (row && row[0] && row[1] !== "0x") {
      try {
        const [value] = ERC721_OPERATOR_ABI.decodeFunctionResult("isApprovedForAll", row[1]);
        approved = Boolean(value);
      } catch {
        approved = null;
      }
    }
    return {
      collection: collection.address,
      collectionName: collection.name,
      operator: operator.address,
      operatorLabel: operator.label,
      approved,
    };
  });
}

/** Display form of an allowance: exact amount, or "unlimited" near uint256 max. */
export function formatAllowance(allowance: bigint, decimals: number, symbol: string): string {
  const UNLIMITED_THRESHOLD = (1n << 255n);
  if (allowance >= UNLIMITED_THRESHOLD) return "Unlimited " + symbol;
  return formatUnits(allowance, decimals) + " " + symbol;
}

const ERC721_SEND_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function setApprovalForAll(address operator, bool approved)",
];

type SentTx = {
  hash: string;
  wait: (confirms?: number, timeout?: number) => Promise<{ status: number | null } | null>;
};

async function awaitSent(tx: SentTx, label: string, chainName: string): Promise<string> {
  let receipt: { status: number | null } | null;
  try {
    receipt = await tx.wait(1, 180_000);
  } catch (cause) {
    if (/timeout/i.test(cause instanceof Error ? cause.message : String(cause))) {
      throw receiptTimeoutError(label, tx.hash, chainName);
    }
    throw cause;
  }
  if (!receipt || receipt.status !== 1) {
    throw new Error(label + " did not confirm successfully on " + chainName + ". Check the explorer before retrying.");
  }
  return tx.hash;
}

/**
 * Send one ERC-721 the account owns, with any signer (embedded or
 * external): ownership re-read, simulation (catches receiver-contract
 * rejection), gas check, chain/account re-assert before signing,
 * receipt awaited. Base collections are the wallet's NFT scope.
 */
export async function sendErc721(options: {
  signer: Signer;
  account: string;
  collection: string;
  tokenId: string;
  to: string;
  chainName?: string;
  nativeSymbol?: string;
  assertBeforeSign?: () => Promise<void>;
  onSubmitted?: (hash: string) => void;
}): Promise<{ txHash: string }> {
  if (!/^\d+$/.test(options.tokenId.trim())) throw new Error("Enter a valid token id.");
  const chainName = options.chainName || "Base";
  const recipient = checkedRecipient(options.to);
  if (recipient.toLowerCase() === options.account.toLowerCase()) {
    throw new Error("That recipient is this same wallet. Enter a different destination address.");
  }
  const nft = new Contract(checkedContract(options.collection, "collection contract"), ERC721_SEND_ABI, options.signer);
  const id = BigInt(options.tokenId.trim());
  const currentOwner = String(await nft.ownerOf(id));
  if (getAddress(currentOwner).toLowerCase() !== options.account.toLowerCase()) {
    throw new Error("This wallet does not own token " + options.tokenId.trim() + " (owner is " + currentOwner + "). Nothing was sent.");
  }
  await nft.safeTransferFrom.staticCall(options.account, recipient, id);
  await assertGasAffordable(
    options.signer,
    options.account,
    () => nft.safeTransferFrom.estimateGas(options.account, recipient, id) as Promise<bigint>,
    "NFT transfer",
    { nativeSymbol: options.nativeSymbol, chainName },
  );
  await options.assertBeforeSign?.();
  const tx = (await nft.safeTransferFrom(options.account, recipient, id)) as SentTx;
  options.onSubmitted?.(tx.hash);
  const txHash = await awaitSent(tx, "NFT transfer", chainName);
  return { txHash };
}

/** Revoke an NFT operator approval (setApprovalForAll false), guarded like sends. */
export async function revokeNftOperator(options: {
  signer: Signer;
  account: string;
  collection: string;
  operator: string;
  chainName?: string;
  nativeSymbol?: string;
  assertBeforeSign?: () => Promise<void>;
  onSubmitted?: (hash: string) => void;
}): Promise<{ txHash: string | null }> {
  const chainName = options.chainName || "Base";
  const operator = checkedContract(options.operator, "operator");
  const nft = new Contract(checkedContract(options.collection, "collection contract"), ERC721_SEND_ABI, options.signer);
  const approved = Boolean(await nft.isApprovedForAll(options.account, operator));
  if (!approved) return { txHash: null };
  await nft.setApprovalForAll.staticCall(operator, false);
  await assertGasAffordable(
    options.signer,
    options.account,
    () => nft.setApprovalForAll.estimateGas(operator, false) as Promise<bigint>,
    "operator revoke",
    { nativeSymbol: options.nativeSymbol, chainName },
  );
  await options.assertBeforeSign?.();
  const tx = (await nft.setApprovalForAll(operator, false)) as SentTx;
  options.onSubmitted?.(tx.hash);
  const txHash = await awaitSent(tx, "Operator revoke", chainName);
  const still = Boolean(await nft.isApprovedForAll(options.account, operator));
  if (still) {
    throw new Error("Revoke confirmed but the operator approval is still active. Check the explorer before retrying.");
  }
  return { txHash };
}
