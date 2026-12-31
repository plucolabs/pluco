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

/** Storage could not be read/written/verified: locks are unknown, so
 * every caller must fail closed (never plan/sign as if unlocked). */
export class UtxoLockStorageError extends Error {
  readonly code = "UTXO_LOCK_STORAGE";
  constructor(message = "Bitcoin UTXO locks could not be stored in this browser, so signing is blocked to avoid a double-spend. Enable site storage and try again; nothing was signed.") {
    super(message);
    this.name = "UtxoLockStorageError";
  }
}

export function loadUtxoLocks(address: string, now = Date.now()): UtxoLock[] {
  const key = storageKey(address);
  if (!key) return [];
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    throw new UtxoLockStorageError();
  }
  if (!raw) return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new UtxoLockStorageError();
  }
  if (!Array.isArray(json)) throw new UtxoLockStorageError();
  return parseUtxoLocks(json, now);
}

function saveUtxoLocks(address: string, locks: UtxoLock[], now = Date.now()): UtxoLock[] {
  const parsed = parseUtxoLocks(locks, now);
  const key = storageKey(address);
  if (!key) throw new UtxoLockStorageError();
  try {
    window.localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    throw new UtxoLockStorageError();
  }
  // Verify by re-reading: a write that did not stick (quota, private
  // mode, another tab overwriting) must fail closed, not pretend the
  // coins are locked.
  const reread = loadUtxoLocks(address, now);
  const byOutpoint = new Map(reread.map((lock) => [lock.outpoint, lock]));
  for (const lock of parsed) {
    const stored = byOutpoint.get(lock.outpoint);
    if (!stored || stored.spentBy !== lock.spentBy) throw new UtxoLockStorageError();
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
  if (new Set(outpoints.map((row) => outpointKey(row.txid, row.vout))).size > MAX_UTXO_LOCKS) {
    throw new UtxoLockStorageError(
      "This Bitcoin transaction spends more than " + MAX_UTXO_LOCKS +
      " inputs, above the UTXO-lock safety limit, so it cannot be locked against a double-spend. Nothing was signed.",
    );
  }
  const byKey = new Map(loadUtxoLocks(address, now).map((lock) => [lock.outpoint, lock]));
  for (const outpoint of outpoints) {
    const key = outpointKey(outpoint.txid, outpoint.vout);
    byKey.set(key, { outpoint: key, spentBy: spentBy?.toLowerCase() ?? null, lockedAt: now });
  }
  if (byKey.size > MAX_UTXO_LOCKS) {
    // The persisted cap would evict older pending locks: fail closed.
    throw new UtxoLockStorageError(
      "Too many Bitcoin UTXOs are already locked by pending broadcasts to lock this transaction safely. Wait for a confirmation, then try again; nothing was signed.",
    );
  }
  return saveUtxoLocks(address, [...byKey.values()], now);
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
  return saveUtxoLocks(address, remaining, now);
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
export type TryLockUtxosResult = {
  locked: boolean;
  conflict: UtxoLock | null;
  /** Why locking failed, when it did (absent on success). */
  reason?: "conflict" | "storage" | "too-many-inputs";
};

export function tryLockUtxos(
  address: string,
  outpoints: readonly { txid: string; vout: number }[],
  spentBy: string,
  now = Date.now(),
): TryLockUtxosResult {
  const keys = new Set(outpoints.map((row) => outpointKey(row.txid, row.vout)));
  if (keys.size > MAX_UTXO_LOCKS) {
    return { locked: false, conflict: null, reason: "too-many-inputs" };
  }
  try {
    const existing = loadUtxoLocks(address, now);
    const conflict = existing.find(
      (lock) => keys.has(lock.outpoint) && lock.spentBy !== spentBy.toLowerCase(),
    ) ?? null;
    if (conflict) return { locked: false, conflict, reason: "conflict" };
    const total = new Set([...existing.map((lock) => lock.outpoint), ...keys]);
    if (total.size > MAX_UTXO_LOCKS) {
      return { locked: false, conflict: null, reason: "too-many-inputs" };
    }
    // lockUtxos writes AND verify-re-reads; storage failure throws and
    // is reported as a failed lock — never as "locked" or "unlocked".
    lockUtxos(address, outpoints, spentBy, now);
  } catch (cause) {
    if (cause instanceof UtxoLockStorageError) {
      return { locked: false, conflict: null, reason: "storage" };
    }
    throw cause;
  }
  return { locked: true, conflict: null };
}

/**
 * tryLockUtxos under the Web Locks API when available, so the
 * check+write is atomic across tabs (localStorage alone has no
 * compare-and-swap). Without Web Locks the synchronous check+write+
 * verify-re-read in tryLockUtxos is the fallback.
 */
export async function tryLockUtxosLocked(
  address: string,
  outpoints: readonly { txid: string; vout: number }[],
  spentBy: string,
  now = Date.now(),
): Promise<TryLockUtxosResult> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks && typeof locks.request === "function") {
    return locks.request(
      "pluco-btc-utxo-locks:" + address.trim().toLowerCase(),
      async () => tryLockUtxos(address, outpoints, spentBy, now),
    );
  }
  return tryLockUtxos(address, outpoints, spentBy, now);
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
  return saveUtxoLocks(address, remaining, now);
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
