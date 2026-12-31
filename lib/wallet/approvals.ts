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
import { guardBroadcast, outcomeUnknownError } from "../tx-errors.ts";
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
  discovered: DiscoveredTokenApproval[] = [],
): Promise<TokenApproval[]> {
  const chain = evmChainById(chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(chainId) + ").");
  const tokens = approvalScanTokens(chainId, custom);
  const spenders = knownSpendersFor(chainId, marketplace);
  const plan: Array<{ token: ApprovalScanToken; spender: KnownSpender }> = [];
  const planned = new Set<string>();
  const addPair = (token: ApprovalScanToken, spender: KnownSpender) => {
    const key = token.address.toLowerCase() + ":" + spender.address.toLowerCase();
    if (planned.has(key)) return;
    planned.add(key);
    plan.push({ token, spender });
  };
  for (const token of tokens) {
    for (const spender of spenders) addPair(token, spender);
  }
  // Previously discovered approvals stay in scope even if the token left
  // the curated/imported lists or the spender is no longer "known".
  for (const row of discovered) {
    if (row.chainId !== chainId) continue;
    addPair(
      { address: row.tokenAddress, symbol: row.symbol, decimals: row.decimals },
      { address: row.spender, label: row.spenderLabel },
    );
  }
  if (!plan.length) return [];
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
  discovered: DiscoveredNftApproval[] = [],
): Promise<NftOperatorApproval[]> {
  const bounded = collections.slice(0, cap);
  const chain = evmChainById(8453);
  if (!chain) return [];
  const plan: Array<{ collection: { address: string; name: string }; operator: KnownSpender }> = [];
  const planned = new Set<string>();
  const addPair = (collection: { address: string; name: string }, operator: KnownSpender) => {
    const key = collection.address.toLowerCase() + ":" + operator.address.toLowerCase();
    if (planned.has(key)) return;
    planned.add(key);
    plan.push({ collection, operator });
  };
  for (const collection of bounded) {
    for (const operator of operators) addPair(collection, operator);
  }
  for (const row of discovered) {
    addPair(
      { address: row.collection, name: row.collectionName },
      { address: row.operator, label: row.operatorLabel },
    );
  }
  if (!plan.length) return [];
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

// Every send below goes through guardBroadcast: user rejection
// rethrows (nothing sent), status-0/cancelled replacement is a
// definite failure, repriced+status-1 confirms, and ANY other
// post-send error (timeout, network, other replacement) is
// outcome-unknown carrying the hash so callers lock signing.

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
  /** EVM chain the collection lives on (pinned in tx overrides). */
  chainId?: number;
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
  const tx = await guardBroadcast(
    () => nft.safeTransferFrom(options.account, recipient, id, { chainId: options.chainId ?? 8453 }) as Promise<SentTx>,
    "NFT transfer",
    chainName,
    options.onSubmitted,
    180_000,
  );
  return { txHash: tx.hash };
}

/** Revoke an NFT operator approval (setApprovalForAll false), guarded like sends. */
export async function revokeNftOperator(options: {
  signer: Signer;
  account: string;
  collection: string;
  operator: string;
  /** EVM chain the collection lives on (pinned in tx overrides). */
  chainId?: number;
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
  const tx = await guardBroadcast(
    () => nft.setApprovalForAll(operator, false, { chainId: options.chainId ?? 8453 }) as Promise<SentTx>,
    "Operator revoke",
    chainName,
    options.onSubmitted,
    180_000,
  );
  const txHash = tx.hash;
  let still: boolean;
  try {
    still = Boolean(await nft.isApprovedForAll(options.account, operator));
  } catch (cause) {
    // Post-broadcast re-read failure: outcome unknown, lock.
    throw outcomeUnknownError("Operator revoke", txHash, chainName, cause);
  }
  if (still) {
    throw outcomeUnknownError("Operator revoke", txHash, chainName,
      new Error("Revoke confirmed but the operator approval is still active."));
  }
  return { txHash };
}


// --- Discovered approvals, persisted per account ---------------------------
//
// A scan can only check pairs it knows about. When a scan finds an
// active approval, the exact (chain, token, spender) / (collection,
// operator) / Permit2 (token, spender) pair is persisted in
// localStorage for this account, so later scans keep checking it even
// if the token is un-imported, leaves the curated list, or the spender
// stops being a "known" spender. Pairs re-read as zero/false are
// pruned; pairs whose read failed (unknown) are kept.

export type DiscoveredTokenApproval = {
  chainId: number;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  spender: string;
  spenderLabel: string;
  discoveredAt: number;
  lastSeenAt: number;
};

export type DiscoveredNftApproval = {
  collection: string;
  collectionName: string;
  operator: string;
  operatorLabel: string;
  discoveredAt: number;
  lastSeenAt: number;
};

export type DiscoveredPermit2Approval = {
  chainId: number;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  permit2: string;
  spender: string;
  spenderLabel: string;
  discoveredAt: number;
  lastSeenAt: number;
};

export type DiscoveredApprovals = {
  tokens: DiscoveredTokenApproval[];
  nfts: DiscoveredNftApproval[];
  permit2: DiscoveredPermit2Approval[];
};

export const MAX_DISCOVERED_APPROVALS = 200;
const DISCOVERED_KEY_PREFIX = "pluco.discovered-approvals.v1.";
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function discoveredKey(account: string): string | null {
  const normalized = account.trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(normalized) ? DISCOVERED_KEY_PREFIX + normalized : null;
}

function validRow(row: unknown): Record<string, unknown> | null {
  return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
}
function str(row: Record<string, unknown>, key: string, max = 80): string | null {
  const value = row[key];
  return typeof value === "string" && value && value.length <= max ? value : null;
}
function num(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseDiscoveredApprovals(json: unknown): DiscoveredApprovals {
  const root = validRow(json) ?? {};
  const tokens: DiscoveredTokenApproval[] = [];
  for (const raw of Array.isArray(root.tokens) ? root.tokens : []) {
    const row = validRow(raw); if (!row) continue;
    const chainId = num(row, "chainId"), decimals = num(row, "decimals");
    const tokenAddress = str(row, "tokenAddress", 42), spender = str(row, "spender", 42);
    if (chainId === null || decimals === null || !tokenAddress || !spender ||
        !ADDRESS_RE.test(tokenAddress) || !ADDRESS_RE.test(spender)) continue;
    tokens.push({
      chainId, tokenAddress, spender, decimals,
      symbol: str(row, "symbol", 32) ?? "TOKEN",
      spenderLabel: str(row, "spenderLabel") ?? "Discovered spender",
      discoveredAt: num(row, "discoveredAt") ?? 0,
      lastSeenAt: num(row, "lastSeenAt") ?? 0,
    });
    if (tokens.length >= MAX_DISCOVERED_APPROVALS) break;
  }
  const nfts: DiscoveredNftApproval[] = [];
  for (const raw of Array.isArray(root.nfts) ? root.nfts : []) {
    const row = validRow(raw); if (!row) continue;
    const collection = str(row, "collection", 42), operator = str(row, "operator", 42);
    if (!collection || !operator || !ADDRESS_RE.test(collection) || !ADDRESS_RE.test(operator)) continue;
    nfts.push({
      collection, operator,
      collectionName: str(row, "collectionName", 120) ?? "Collection",
      operatorLabel: str(row, "operatorLabel") ?? "Discovered operator",
      discoveredAt: num(row, "discoveredAt") ?? 0,
      lastSeenAt: num(row, "lastSeenAt") ?? 0,
    });
    if (nfts.length >= MAX_DISCOVERED_APPROVALS) break;
  }
  const permit2: DiscoveredPermit2Approval[] = [];
  for (const raw of Array.isArray(root.permit2) ? root.permit2 : []) {
    const row = validRow(raw); if (!row) continue;
    const chainId = num(row, "chainId"), decimals = num(row, "decimals");
    const tokenAddress = str(row, "tokenAddress", 42);
    const permit2Address = str(row, "permit2", 42), spender = str(row, "spender", 42);
    if (chainId === null || decimals === null || !tokenAddress || !permit2Address || !spender ||
        !ADDRESS_RE.test(tokenAddress) || !ADDRESS_RE.test(permit2Address) || !ADDRESS_RE.test(spender)) continue;
    permit2.push({
      chainId, tokenAddress, decimals, permit2: permit2Address, spender,
      symbol: str(row, "symbol", 32) ?? "TOKEN",
      spenderLabel: str(row, "spenderLabel") ?? "Discovered spender",
      discoveredAt: num(row, "discoveredAt") ?? 0,
      lastSeenAt: num(row, "lastSeenAt") ?? 0,
    });
    if (permit2.length >= MAX_DISCOVERED_APPROVALS) break;
  }
  return { tokens, nfts, permit2 };
}

export function loadDiscoveredApprovals(account: string): DiscoveredApprovals {
  const key = discoveredKey(account);
  if (!key) return { tokens: [], nfts: [], permit2: [] };
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? parseDiscoveredApprovals(JSON.parse(raw)) : { tokens: [], nfts: [], permit2: [] };
  } catch {
    return { tokens: [], nfts: [], permit2: [] };
  }
}

export function saveDiscoveredApprovals(account: string, value: DiscoveredApprovals): DiscoveredApprovals {
  const parsed = parseDiscoveredApprovals(value);
  const key = discoveredKey(account);
  if (key) {
    try { window.localStorage.setItem(key, JSON.stringify(parsed)); } catch { /* storage unavailable */ }
  }
  return parsed;
}

/**
 * Fold one scan's results into the persisted set: active rows are
 * upserted, rows re-read as zero/false are pruned, unknown (null)
 * reads keep any existing entry untouched.
 */
export function mergeDiscoveredApprovals(
  previous: DiscoveredApprovals,
  found: {
    tokens?: TokenApproval[];
    nfts?: NftOperatorApproval[];
    permit2?: Permit2Approval[];
  },
  now = Date.now(),
): DiscoveredApprovals {
  const tokens = new Map(previous.tokens.map((row) => [
    row.chainId + ":" + row.tokenAddress.toLowerCase() + ":" + row.spender.toLowerCase(), row,
  ]));
  for (const row of found.tokens ?? []) {
    const key = row.chainId + ":" + row.tokenAddress.toLowerCase() + ":" + row.spender.toLowerCase();
    if (row.allowance === null) continue;
    if (row.allowance === 0n) { tokens.delete(key); continue; }
    const existing = tokens.get(key);
    tokens.set(key, {
      chainId: row.chainId, tokenAddress: row.tokenAddress, symbol: row.symbol,
      decimals: row.decimals, spender: row.spender, spenderLabel: row.spenderLabel,
      discoveredAt: existing?.discoveredAt ?? now, lastSeenAt: now,
    });
  }
  const nfts = new Map(previous.nfts.map((row) => [
    row.collection.toLowerCase() + ":" + row.operator.toLowerCase(), row,
  ]));
  for (const row of found.nfts ?? []) {
    const key = row.collection.toLowerCase() + ":" + row.operator.toLowerCase();
    if (row.approved === null) continue;
    if (!row.approved) { nfts.delete(key); continue; }
    const existing = nfts.get(key);
    nfts.set(key, {
      collection: row.collection, collectionName: row.collectionName,
      operator: row.operator, operatorLabel: row.operatorLabel,
      discoveredAt: existing?.discoveredAt ?? now, lastSeenAt: now,
    });
  }
  const permit2 = new Map(previous.permit2.map((row) => [
    row.chainId + ":" + row.tokenAddress.toLowerCase() + ":" + row.spender.toLowerCase(), row,
  ]));
  for (const row of found.permit2 ?? []) {
    const key = row.chainId + ":" + row.tokenAddress.toLowerCase() + ":" + row.spender.toLowerCase();
    if (row.amount === null) continue;
    if (row.amount === 0n) { permit2.delete(key); continue; }
    const existing = permit2.get(key);
    permit2.set(key, {
      chainId: row.chainId, tokenAddress: row.tokenAddress, symbol: row.symbol,
      decimals: row.decimals, permit2: row.permit2, spender: row.spender,
      spenderLabel: row.spenderLabel,
      discoveredAt: existing?.discoveredAt ?? now, lastSeenAt: now,
    });
  }
  const cap = <T,>(rows: T[]): T[] => rows.slice(-MAX_DISCOVERED_APPROVALS);
  return { tokens: cap([...tokens.values()]), nfts: cap([...nfts.values()]), permit2: cap([...permit2.values()]) };
}

// --- Permit2 internal allowances -------------------------------------------
//
// Approving Permit2 on a token is only half the picture: inside
// Permit2, allowance(owner, token, spender) is what lets a spender
// (LI.FI diamond / Permit2 proxy) actually pull the token, with an
// expiration. Those internal allowances are read here and revocable
// via Permit2.approve(token, spender, 0, 0).

const PERMIT2_ALLOWANCE_ABI = new Interface([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);
const PERMIT2_APPROVE_ABI = [
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
];

export type Permit2Approval = {
  chainId: number;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  permit2: string;
  spender: string;
  spenderLabel: string;
  /** Raw Permit2-internal amount; null when that read failed (unknown). */
  amount: bigint | null;
  /** Unix seconds; null when unknown. */
  expiration: number | null;
  nonce: number | null;
};

/** Spenders checked inside Permit2: the LI.FI diamond and Permit2 proxy. */
export function permit2SpendersFor(chainId: number): KnownSpender[] {
  const chain = evmChainById(chainId);
  if (!chain) return [];
  return [
    { address: chain.lifi.diamond, label: "LI.FI diamond (swap router)" },
    { address: chain.lifi.permit2Proxy, label: "LI.FI Permit2 proxy" },
  ].filter((spender, index, all) =>
    ADDRESS_RE.test(spender.address) &&
    spender.address.toLowerCase() !== ZERO_ADDRESS.toLowerCase() &&
    all.findIndex((other) => other.address.toLowerCase() === spender.address.toLowerCase()) === index);
}

export async function scanPermit2Approvals(
  owner: string,
  chainId: number,
  custom: CustomToken[] = [],
  discovered: DiscoveredPermit2Approval[] = [],
): Promise<Permit2Approval[]> {
  const chain = evmChainById(chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(chainId) + ").");
  const permit2 = chain.lifi.permit2;
  if (!ADDRESS_RE.test(permit2) || permit2.toLowerCase() === ZERO_ADDRESS.toLowerCase()) return [];
  const plan: Array<{ token: ApprovalScanToken; spender: KnownSpender }> = [];
  const planned = new Set<string>();
  const addPair = (token: ApprovalScanToken, spender: KnownSpender) => {
    const key = token.address.toLowerCase() + ":" + spender.address.toLowerCase();
    if (planned.has(key)) return;
    planned.add(key);
    plan.push({ token, spender });
  };
  for (const token of approvalScanTokens(chainId, custom)) {
    for (const spender of permit2SpendersFor(chainId)) addPair(token, spender);
  }
  for (const row of discovered) {
    if (row.chainId !== chainId) continue;
    addPair(
      { address: row.tokenAddress, symbol: row.symbol, decimals: row.decimals },
      { address: row.spender, label: row.spenderLabel },
    );
  }
  if (!plan.length) return [];
  const provider = getChainProvider(chainId);
  const multicall = new Contract(chain.multicallAddress, MULTICALL_ABI, provider);
  const calls = plan.map(({ token, spender }) => ({
    target: permit2,
    allowFailure: true,
    callData: PERMIT2_ALLOWANCE_ABI.encodeFunctionData("allowance", [owner, token.address, spender.address]),
  }));
  const rows = (await multicall.aggregate3(calls)) as [boolean, string][];
  return plan.map(({ token, spender }, index) => {
    const row = rows[index];
    let amount: bigint | null = null;
    let expiration: number | null = null;
    let nonce: number | null = null;
    if (row && row[0] && row[1] !== "0x") {
      try {
        const decoded = PERMIT2_ALLOWANCE_ABI.decodeFunctionResult("allowance", row[1]);
        amount = BigInt(decoded[0] as bigint);
        expiration = Number(decoded[1] as bigint);
        nonce = Number(decoded[2] as bigint);
      } catch {
        amount = null; expiration = null; nonce = null;
      }
    }
    return {
      chainId, tokenAddress: token.address, symbol: token.symbol, decimals: token.decimals,
      permit2, spender: spender.address, spenderLabel: spender.label,
      amount, expiration, nonce,
    };
  });
}

/** Display form of a Permit2 amount (uint160 max reads as unlimited). */
export function formatPermit2Amount(amount: bigint, decimals: number, symbol: string): string {
  if (amount >= (1n << 160n) - 1n) return "Unlimited " + symbol;
  return formatUnits(amount, decimals) + " " + symbol;
}

export function permit2ExpirationLabel(expiration: number | null, nowSeconds = Math.floor(Date.now() / 1000)): string {
  if (expiration === null) return "expiration unknown";
  if (expiration === 0) return "no expiration set";
  if (expiration <= nowSeconds) return "expired " + new Date(expiration * 1000).toLocaleDateString();
  return "expires " + new Date(expiration * 1000).toLocaleDateString();
}

/** Revoke a Permit2-internal allowance: approve(token, spender, 0, 0), guarded. */
export async function revokePermit2Allowance(options: {
  signer: Signer;
  account: string;
  chainId: number;
  tokenAddress: string;
  spender: string;
  chainName?: string;
  nativeSymbol?: string;
  assertBeforeSign?: () => Promise<void>;
  onSubmitted?: (hash: string) => void;
}): Promise<{ txHash: string | null }> {
  const chain = evmChainById(options.chainId);
  if (!chain) throw new Error("Unsupported chain (" + String(options.chainId) + ").");
  const chainName = options.chainName || chain.name;
  const token = checkedContract(options.tokenAddress, "token contract");
  const spender = checkedContract(options.spender, "Permit2 spender");
  const permit2 = new Contract(checkedContract(chain.lifi.permit2, "Permit2"), PERMIT2_APPROVE_ABI, options.signer);
  const readAmount = async (): Promise<bigint> => {
    const decoded = await permit2.allowance(options.account, token, spender);
    return BigInt(decoded[0] as bigint);
  };
  if ((await readAmount()) === 0n) return { txHash: null };
  await permit2.approve.staticCall(token, spender, 0n, 0);
  await assertGasAffordable(
    options.signer,
    options.account,
    () => permit2.approve.estimateGas(token, spender, 0n, 0) as Promise<bigint>,
    "Permit2 revoke",
    { nativeSymbol: options.nativeSymbol, chainName },
  );
  await options.assertBeforeSign?.();
  const tx = await guardBroadcast(
    () => permit2.approve(token, spender, 0n, 0, { chainId: options.chainId }) as Promise<SentTx>,
    "Permit2 revoke",
    chainName,
    options.onSubmitted,
    180_000,
  );
  const txHash = tx.hash;
  let remaining: bigint;
  try {
    remaining = await readAmount();
  } catch (cause) {
    throw outcomeUnknownError("Permit2 revoke", txHash, chainName, cause);
  }
  if (remaining !== 0n) {
    throw outcomeUnknownError("Permit2 revoke", txHash, chainName,
      new Error("Revoke confirmed but the Permit2 allowance is still non-zero."));
  }
  return { txHash };
}
