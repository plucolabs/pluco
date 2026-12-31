/**
 * Persisted Bitcoin UTXO locks (per BTC address, this browser).
 *
 * When this wallet broadcasts (or may have broadcast) a transaction
 * spending specific UTXOs, those outpoints are locked in localStorage
 * so a reload, a second tab, or a mempool indexer lag cannot plan a
 * second spend of the same coins. Locks expire after 24h (a tx still
 * unconfirmed then is stuck/evicted territory the user must resolve on
 * mempool.space), and are pruned early once the outpoint no longer
 * appears in the address's UTXO set (spent/confirmed).
 */

export type UtxoLock = {
  /** "txid:vout" of the locked outpoint (lowercase txid). */
  outpoint: string;
  /** Txid of the transaction spending it, when known. */
  spentBy: string | null;
  lockedAt: number;
};

export const UTXO_LOCK_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_UTXO_LOCKS = 200;
const KEY_PREFIX = "pluco.btc-utxo-locks.v1.";

export function outpointKey(txid: string, vout: number): string {
  return txid.trim().toLowerCase() + ":" + String(vout);
}

function storageKey(address: string): string | null {
  const normalized = address.trim().toLowerCase();
  return /^(bc1[a-z0-9]{11,71}|[13][a-km-z1-9]{25,34})$/.test(normalized)
    ? KEY_PREFIX + normalized
    : null;
}

export function parseUtxoLocks(json: unknown, now = Date.now()): UtxoLock[] {
  if (!Array.isArray(json)) return [];
  const byOutpoint = new Map<string, UtxoLock>();
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.outpoint !== "string" || !/^[0-9a-f]{64}:\d+$/.test(row.outpoint)) continue;
    if (typeof row.lockedAt !== "number" || !Number.isFinite(row.lockedAt) || row.lockedAt <= 0) continue;
    if (now - row.lockedAt > UTXO_LOCK_TTL_MS) continue;
    // A lock timestamped far in the future would outlive its TTL.
    if (row.lockedAt > now + 5 * 60_000) continue;
    const lock: UtxoLock = {
      outpoint: row.outpoint,
      spentBy: typeof row.spentBy === "string" && /^[0-9a-fA-F]{64}$/.test(row.spentBy)
        ? row.spentBy.toLowerCase()
        : null,
      lockedAt: row.lockedAt,
    };
    const existing = byOutpoint.get(lock.outpoint);
    if (!existing || lock.lockedAt > existing.lockedAt) byOutpoint.set(lock.outpoint, lock);
  }
  // Cap keeps the NEWEST locks: the most recent broadcasts are the ones
  // still pending, so dropping them first would reopen a double-spend.
  return [...byOutpoint.values()]
    .sort((a, b) => b.lockedAt - a.lockedAt)
    .slice(0, MAX_UTXO_LOCKS);
}

export function loadUtxoLocks(address: string, now = Date.now()): UtxoLock[] {
  const key = storageKey(address);
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? parseUtxoLocks(JSON.parse(raw), now) : [];
  } catch {
    return [];
  }
}

function saveUtxoLocks(address: string, locks: UtxoLock[]): UtxoLock[] {
  const parsed = parseUtxoLocks(locks);
  const key = storageKey(address);
  if (key) {
    try { window.localStorage.setItem(key, JSON.stringify(parsed)); } catch { /* storage unavailable */ }
  }
  return parsed;
}

/** Lock outpoints spent by `spentBy` (broadcast or outcome-unknown). */
export function lockUtxos(
  address: string,
  outpoints: readonly { txid: string; vout: number }[],
  spentBy: string | null,
  now = Date.now(),
): UtxoLock[] {
  const byKey = new Map(loadUtxoLocks(address, now).map((lock) => [lock.outpoint, lock]));
  for (const outpoint of outpoints) {
    const key = outpointKey(outpoint.txid, outpoint.vout);
    byKey.set(key, { outpoint: key, spentBy: spentBy?.toLowerCase() ?? null, lockedAt: now });
  }
  return saveUtxoLocks(address, [...byKey.values()]);
}

/** Locked outpoint keys ("txid:vout") currently in force for an address. */
export function lockedOutpointKeys(address: string, now = Date.now()): Set<string> {
  return new Set(loadUtxoLocks(address, now).map((lock) => lock.outpoint));
}

/**
 * Drop locks whose outpoint is no longer in the live UTXO set (the
 * spend confirmed or the coin is otherwise gone). Returns remaining.
 */
export function pruneUtxoLocks(
  address: string,
  liveOutpoints: readonly { txid: string; vout: number }[],
  now = Date.now(),
): UtxoLock[] {
  const live = new Set(liveOutpoints.map((row) => outpointKey(row.txid, row.vout)));
  const remaining = loadUtxoLocks(address, now).filter((lock) => live.has(lock.outpoint));
  return saveUtxoLocks(address, remaining);
}

/** True when any of these outpoints is locked by a different transaction. */
export function conflictingLock(
  locks: readonly UtxoLock[],
  outpoints: readonly { txid: string; vout: number }[],
): UtxoLock | null {
  const keys = new Set(outpoints.map((row) => outpointKey(row.txid, row.vout)));
  return locks.find((lock) => keys.has(lock.outpoint)) ?? null;
}

/**
 * Re-check locks and lock optimistically in one synchronous step,
 * immediately before signing: no await between the check and the write,
 * so a second tab/flow that locked these coins after review is caught
 * here instead of double-spending. A lock already held by this same
 * transaction (same spentBy txid) is not a conflict. On conflict
 * nothing is written and the caller must not sign.
 */
export function tryLockUtxos(
  address: string,
  outpoints: readonly { txid: string; vout: number }[],
  spentBy: string,
  now = Date.now(),
): { locked: boolean; conflict: UtxoLock | null } {
  const existing = loadUtxoLocks(address, now);
  const keys = new Set(outpoints.map((row) => outpointKey(row.txid, row.vout)));
  const conflict = existing.find(
    (lock) => keys.has(lock.outpoint) && lock.spentBy !== spentBy.toLowerCase(),
  ) ?? null;
  if (conflict) return { locked: false, conflict };
  lockUtxos(address, outpoints, spentBy, now);
  return { locked: true, conflict: null };
}

/**
 * Release optimistic locks after a DEFINITE rejection (user cancelled
 * signing, or the node rejected the broadcast with a 4xx). Only locks
 * held by this exact transaction are removed — another flow's lock on
 * the same coin is never cleared here.
 */
export function unlockUtxos(
  address: string,
  outpoints: readonly { txid: string; vout: number }[],
  spentBy: string,
  now = Date.now(),
): UtxoLock[] {
  const keys = new Set(outpoints.map((row) => outpointKey(row.txid, row.vout)));
  const remaining = loadUtxoLocks(address, now).filter(
    (lock) => !(keys.has(lock.outpoint) && lock.spentBy === spentBy.toLowerCase()),
  );
  return saveUtxoLocks(address, remaining);
}

/**
 * True only for a definite signing rejection (the user cancelled in
 * the wallet): proof no signature was produced, so optimistic locks
 * may be released. Network/unknown signing errors keep the locks.
 */
export function isDefiniteSigningRejection(cause: unknown): boolean {
  const record = cause && typeof cause === "object" ? (cause as { code?: unknown }) : null;
  if (record?.code === 4001 || record?.code === "4001" || record?.code === "ACTION_REJECTED") return true;
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  return /user (rejected|denied|cancelled|canceled)|rejected the request|request rejected|exited_auth_flow|signing (was )?cancelled/i.test(message);
}
