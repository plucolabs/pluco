/**
 * Wallet activity: a local pending/recent transaction store plus the
 * two honest status sources for it.
 *
 * - Local store (per account, capped): every EVM send/swap/approval
 *   revoke/NFT send and BTC send this browser submits is recorded at
 *   submission time as `pending`, then settled to confirmed/failed when
 *   its receipt is known. Cross-chain LI.FI swaps stay `pending` with
 *   their route (from/to chain) until LI.FI /status reports settlement.
 *   This is this browser's record only — it is labelled as such and
 *   never presented as a complete onchain history.
 * - LI.FI /status polling for cross-chain settlement: bounded (the
 *   caller polls a limited number of times), states mapped honestly
 *   (DONE / FAILED / PENDING / NOT_FOUND / INVALID stay distinct; an
 *   unknown status is never shown as settled).
 * - Bitcoin history from mempool.space address transactions (the same
 *   public source as the balance), parsed defensively and capped.
 */

import { BITCOIN_CHAIN_ID, BITCOIN_EXPLORER } from "../chains.ts";

export type WalletActivityKind =
  | "send" | "swap" | "bitcoin-send" | "approval" | "approval-revoke" | "nft-send"
  | "mint" | "launch" | "list" | "buy" | "offer" | "claim" | "market";
export type WalletActivityStatus = "pending" | "confirmed" | "failed" | "unknown";

export type WalletActivity = {
  id: string;
  kind: WalletActivityKind;
  status: WalletActivityStatus;
  /** Human label, e.g. "Send 0.1 ETH on Base". */
  label: string;
  chainId: number;
  /** Destination chain for cross-chain swaps, when different. */
  toChainId?: number;
  txHash: string;
  /** Epoch ms when submitted from this browser. */
  at: number;
  /** LI.FI bridge/tool name for /status polling, when known. */
  bridge?: string;
  /** Last settlement note from LI.FI /status, when polled. */
  settlement?: string;
};

export const MAX_ACTIVITY = 100;
const KEY_PREFIX = "pluco.wallet-activity.v1.";

function storageKey(account: string): string | null {
  const normalized = account.trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(normalized) ? KEY_PREFIX + normalized : null;
}

const KINDS = new Set([
  "send", "swap", "bitcoin-send", "approval", "approval-revoke", "nft-send",
  "mint", "launch", "list", "buy", "offer", "claim", "market",
]);
const STATUSES = new Set(["pending", "confirmed", "failed", "unknown"]);

export function parseWalletActivity(json: unknown): WalletActivity[] {
  if (!Array.isArray(json)) return [];
  const out: WalletActivity[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) continue;
    if (typeof row.kind !== "string" || !KINDS.has(row.kind)) continue;
    if (typeof row.status !== "string" || !STATUSES.has(row.status)) continue;
    if (typeof row.label !== "string" || !row.label) continue;
    if (typeof row.chainId !== "number" || !Number.isFinite(row.chainId)) continue;
    if (typeof row.txHash !== "string" || !row.txHash) continue;
    if (typeof row.at !== "number" || !Number.isFinite(row.at) || row.at <= 0) continue;
    out.push({
      id: row.id,
      kind: row.kind as WalletActivityKind,
      status: row.status as WalletActivityStatus,
      label: row.label.slice(0, 160),
      chainId: row.chainId,
      toChainId: typeof row.toChainId === "number" && Number.isFinite(row.toChainId) ? row.toChainId : undefined,
      txHash: row.txHash,
      at: row.at,
      bridge: typeof row.bridge === "string" && row.bridge ? row.bridge.slice(0, 64) : undefined,
      settlement: typeof row.settlement === "string" && row.settlement ? row.settlement.slice(0, 200) : undefined,
    });
  }
  return capWalletActivity(out);
}

/**
 * Cap the stored list WITHOUT ever evicting a pending/unknown row:
 * those rows are the persisted signing locks, so dropping one to make
 * room for settled history would silently unlock a flow whose outcome
 * is still unknown. Settled (confirmed/failed) rows fill only the
 * slots left under the cap; if pending/unknown alone exceed the cap,
 * they are all kept (the list grows past the cap until they settle).
 */
export function capWalletActivity(rows: WalletActivity[], max = MAX_ACTIVITY): WalletActivity[] {
  const sorted = [...rows].sort((a, b) => b.at - a.at);
  const locked = sorted.filter((row) => row.status === "pending" || row.status === "unknown");
  const settled = sorted.filter((row) => row.status !== "pending" && row.status !== "unknown");
  const settledSlots = Math.max(0, max - locked.length);
  return [...locked, ...settled.slice(0, settledSlots)].sort((a, b) => b.at - a.at);
}

export function loadWalletActivity(account: string): WalletActivity[] {
  const key = storageKey(account);
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? parseWalletActivity(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function saveWalletActivity(account: string, rows: WalletActivity[]): WalletActivity[] {
  const parsed = parseWalletActivity(rows);
  const key = storageKey(account);
  if (key) {
    try {
      window.localStorage.setItem(key, JSON.stringify(parsed));
    } catch {
      // Storage unavailable: activity simply does not persist.
    }
  }
  return parsed;
}

let activityCounter = 0;

/** Record a just-submitted transaction as pending. Returns the stored row. */
export function recordWalletActivity(
  account: string,
  entry: Omit<WalletActivity, "id" | "at" | "status"> & { status?: WalletActivityStatus },
): WalletActivity | null {
  if (!storageKey(account)) return null;
  activityCounter += 1;
  const row: WalletActivity = {
    ...entry,
    id: Date.now().toString(36) + "-" + activityCounter.toString(36) + "-" + entry.txHash.slice(0, 10),
    at: Date.now(),
    status: entry.status ?? "pending",
  };
  const rows = loadWalletActivity(account).filter(
    (existing) => existing.txHash.toLowerCase() !== row.txHash.toLowerCase() || existing.chainId !== row.chainId,
  );
  saveWalletActivity(account, [row, ...rows]);
  return row;
}

/** Settle/update one recorded transaction by hash + chain. */
export function updateWalletActivity(
  account: string,
  chainId: number,
  txHash: string,
  patch: Partial<Pick<WalletActivity, "status" | "settlement" | "bridge">>,
): WalletActivity[] {
  const rows = loadWalletActivity(account).map((row) =>
    row.chainId === chainId && row.txHash.toLowerCase() === txHash.toLowerCase()
      ? { ...row, ...patch }
      : row,
  );
  return saveWalletActivity(account, rows);
}

/**
 * One-line recording for every submission flow (mint, launch, list,
 * buy, offer, claim, market actions…): pending at submission, settled
 * later by the flow itself or by pending reconciliation. Never throws
 * into the flow — recording must not break a submitted transaction.
 */
export function trackWalletActivity(
  account: string | null | undefined,
  kind: WalletActivityKind,
  label: string,
  txHash: string,
  chainId = 8453,
): void {
  if (!account || !txHash) return;
  try {
    recordWalletActivity(account, { kind, label, chainId, txHash });
  } catch {
    // Local record only; a storage failure never blocks the flow.
  }
}

/** Settlement marker written when the user confirms they checked the
 * explorer for an outcome-unknown send and unlocks signing. The row
 * stays `unknown` (its true outcome is still the explorer's to say),
 * but it no longer locks. */
export const UNKNOWN_SEND_CHECKED = "Checked on explorer by user; signing unlocked.";

/**
 * The persisted outcome-unknown send lock for an account, if any: the
 * newest send row still `unknown` and not yet checked/unlocked. Lets
 * the send surface restore its lock after a remount/reload instead of
 * trusting component state alone. Hash-less unknowns cannot be stored
 * here (rows are keyed by hash) and remain session-only.
 */
export function unknownSendLock(rows: WalletActivity[]): WalletActivity | null {
  return rows.find(
    (row) => row.kind === "send" && row.status === "unknown" && row.settlement !== UNKNOWN_SEND_CHECKED,
  ) ?? null;
}

/** Same checked/unlocked marker, for the swap surface's lock rows. */
export const UNKNOWN_SWAP_CHECKED = UNKNOWN_SEND_CHECKED;

/**
 * The persisted swap-signing lock for an account, if any: the newest
 * swap/approval/approval-revoke row still pending or outcome-unknown
 * and not yet checked/unlocked. Restores the swap lock after a
 * remount/reload (a pending row is a submission whose receipt wait
 * was interrupted) and is re-checked before every signature, so a
 * lock taken in another tab/flow is honoured here too.
 *
 * One exception: a cross-chain swap whose SOURCE leg is known settled
 * (source receipt confirmed, or BTC broadcast accepted) stays
 * `pending` only for LI.FI destination settlement — signing a new
 * swap cannot double-spend that source leg, so it does not lock.
 */
export function swapSigningLock(rows: WalletActivity[]): WalletActivity | null {
  const sorted = [...rows].sort((a, b) => b.at - a.at);
  return sorted.find((row) => {
    if (row.kind !== "swap" && row.kind !== "approval" && row.kind !== "approval-revoke") return false;
    if (row.settlement === UNKNOWN_SWAP_CHECKED) return false;
    if (row.status === "unknown") return true;
    if (row.status !== "pending") return false;
    const crossChain = typeof row.toChainId === "number" && row.toChainId !== row.chainId;
    const sourceSettled = crossChain && typeof row.settlement === "string" &&
      (/^Source transaction confirmed/.test(row.settlement) ||
        /^Bitcoin broadcast; awaiting LI\.FI settlement/.test(row.settlement));
    return !sourceSettled;
  }) ?? null;
}

/** Rows reconciliation should poll: pending or outcome-unknown. */
export function reconcilableActivity(rows: WalletActivity[]): WalletActivity[] {
  return rows.filter((row) => row.status === "pending" || row.status === "unknown");
}

/** Receipt status -> activity status; null receipt = still pending. */
export function activityStatusFromReceipt(
  receipt: { status: number | null } | null,
): WalletActivityStatus | null {
  if (!receipt) return null;
  if (receipt.status === 1) return "confirmed";
  if (receipt.status === 0) return "failed";
  return null;
}

/** Cross-chain swaps still awaiting LI.FI settlement. */
export function pendingCrossChain(rows: WalletActivity[]): WalletActivity[] {
  return rows.filter(
    (row) => row.kind === "swap" && row.status === "pending" &&
      typeof row.toChainId === "number" && row.toChainId !== row.chainId,
  );
}

// --- LI.FI /status ----------------------------------------------------------

export type LifiSettlement = {
  /** LI.FI's own status string, uppercased (DONE, FAILED, PENDING, …). */
  status: string;
  substatus: string | null;
  /** True only when LI.FI reports DONE. */
  settled: boolean;
  /** True only when LI.FI reports FAILED. */
  failed: boolean;
  receivingTxHash: string | null;
};

export function parseLifiStatus(json: unknown): LifiSettlement {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const status = typeof record.status === "string" ? record.status.toUpperCase() : "UNKNOWN";
  const substatus = typeof record.substatus === "string" ? record.substatus : null;
  const receiving = record.receiving && typeof record.receiving === "object"
    ? (record.receiving as Record<string, unknown>)
    : null;
  const receivingTxHash = typeof receiving?.txHash === "string" && receiving.txHash
    ? receiving.txHash
    : null;
  return {
    status,
    substatus,
    settled: status === "DONE",
    failed: status === "FAILED",
    receivingTxHash,
  };
}

/**
 * One bounded LI.FI /status read for a cross-chain swap. The caller
 * owns the polling loop and its cap; this never retries on its own.
 */
export async function fetchLifiStatus(entry: WalletActivity): Promise<LifiSettlement> {
  const params = new URLSearchParams({
    txHash: entry.txHash,
    fromChain: String(entry.chainId),
  });
  if (entry.toChainId) params.set("toChain", String(entry.toChainId));
  if (entry.bridge) params.set("bridge", entry.bridge);
  const response = await fetch("https://li.quest/v1/status?" + params.toString(), {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("LI.FI status responded " + response.status + ".");
  return parseLifiStatus(await response.json());
}

// --- Bitcoin history (mempool.space) ---------------------------------------

export type BitcoinHistoryTx = {
  txid: string;
  confirmed: boolean;
  blockTime: number | null;
  /** Net sats for this address (received minus sent), when computable. */
  netSats: bigint | null;
  feeSats: bigint | null;
};

function satsOrNull(value: unknown): bigint | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && Number.isInteger(value)
    ? BigInt(value)
    : null;
}

/** Parse mempool.space /api/address/<address>/txs for one address. */
export function parseBitcoinHistory(json: unknown, address: string, cap = 25): BitcoinHistoryTx[] {
  if (!Array.isArray(json)) return [];
  const out: BitcoinHistoryTx[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const tx = raw as Record<string, unknown>;
    if (typeof tx.txid !== "string" || !/^[0-9a-fA-F]{64}$/.test(tx.txid)) continue;
    const status = tx.status && typeof tx.status === "object"
      ? (tx.status as Record<string, unknown>)
      : {};
    let received = 0n;
    let sent = 0n;
    let computable = true;
    const vout = Array.isArray(tx.vout) ? tx.vout : [];
    for (const output of vout) {
      if (!output || typeof output !== "object") continue;
      const row = output as Record<string, unknown>;
      if (row.scriptpubkey_address === address) {
        const value = satsOrNull(row.value);
        if (value === null) computable = false;
        else received += value;
      }
    }
    const vin = Array.isArray(tx.vin) ? tx.vin : [];
    for (const input of vin) {
      if (!input || typeof input !== "object") continue;
      const prevout = (input as Record<string, unknown>).prevout;
      if (!prevout || typeof prevout !== "object") continue;
      const row = prevout as Record<string, unknown>;
      if (row.scriptpubkey_address === address) {
        const value = satsOrNull(row.value);
        if (value === null) computable = false;
        else sent += value;
      }
    }
    out.push({
      txid: tx.txid,
      confirmed: status.confirmed === true,
      blockTime: typeof status.block_time === "number" && Number.isFinite(status.block_time)
        ? status.block_time
        : null,
      netSats: computable ? received - sent : null,
      feeSats: satsOrNull(tx.fee),
    });
    if (out.length >= cap) break;
  }
  return out;
}

export async function fetchBitcoinHistory(address: string, cap = 25): Promise<BitcoinHistoryTx[]> {
  if (!/^(bc1[a-zA-HJ-NP-Z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address)) {
    throw new Error("That is not a valid Bitcoin address.");
  }
  const response = await fetch(
    BITCOIN_EXPLORER + "/api/address/" + encodeURIComponent(address) + "/txs",
    { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) },
  );
  if (!response.ok) throw new Error("Bitcoin history service responded " + response.status + ".");
  return parseBitcoinHistory(await response.json(), address, cap);
}

/** One mempool.space tx-status read for pending BTC reconciliation. */
export async function fetchBitcoinTxConfirmed(txid: string): Promise<boolean | null> {
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) return null;
  const response = await fetch(BITCOIN_EXPLORER + "/api/tx/" + txid.toLowerCase() + "/status", {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null; // not seen (yet) — unknown, not failed
  if (!response.ok) throw new Error("Bitcoin tx status responded " + response.status + ".");
  const json = (await response.json()) as { confirmed?: unknown };
  return json.confirmed === true ? true : json.confirmed === false ? false : null;
}

export { BITCOIN_CHAIN_ID };
