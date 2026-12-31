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
  const out: UtxoLock[] = [];
  const seen = new Set<string>();
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.outpoint !== "string" || !/^[0-9a-f]{64}:\d+$/.test(row.outpoint)) continue;
    if (typeof row.lockedAt !== "number" || !Number.isFinite(row.lockedAt) || row.lockedAt <= 0) continue;
    if (now - row.lockedAt > UTXO_LOCK_TTL_MS) continue;
    if (seen.has(row.outpoint)) continue;
    seen.add(row.outpoint);
    out.push({
      outpoint: row.outpoint,
      spentBy: typeof row.spentBy === "string" && /^[0-9a-fA-F]{64}$/.test(row.spentBy)
        ? row.spentBy.toLowerCase()
        : null,
      lockedAt: row.lockedAt,
    });
    if (out.length >= MAX_UTXO_LOCKS) break;
  }
  return out;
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
