/**
 * Local value history for the wallet chart, keyed by wallet address:
 * one account's history must never paint under another account. Each
 * unlock records the ETH USD value against the time; the chart plots
 * those points over 1D / 1W / 1M and is titled as ETH value. The
 * legacy unkeyed series is ignored (it cannot be attributed to an
 * account safely).
 */

export type ValuePoint = { t: number; usd: number };

const KEY_PREFIX = "pluco.wallet.history.v2.";
const MAX_AGE_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_POINTS = 2_000;

function historyKey(address: string): string | null {
  const normalized = address.trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(normalized) ? KEY_PREFIX + normalized : null;
}

export function loadHistory(address: string): ValuePoint[] {
  const key = historyKey(address);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ValuePoint[];
    return Array.isArray(parsed)
      ? parsed.filter((p) => Number.isFinite(p?.t) && Number.isFinite(p?.usd) && p.usd >= 0)
      : [];
  } catch {
    return [];
  }
}

export function recordValue(usd: number, address: string, now = Date.now()): ValuePoint[] {
  const key = historyKey(address);
  if (!key || !Number.isFinite(usd) || usd < 0) return key ? loadHistory(address) : [];
  const points = loadHistory(address).filter((p) => now - p.t <= MAX_AGE_MS);
  const last = points[points.length - 1];
  // One point per minute at most.
  if (!last || now - last.t > 60_000) points.push({ t: now, usd });
  else points[points.length - 1] = { t: now, usd };
  const capped = points.slice(-MAX_POINTS);
  try {
    localStorage.setItem(key, JSON.stringify(capped));
  } catch {
    // Storage full or unavailable; the chart just has no history.
  }
  return capped;
}

export function pointsSince(points: ValuePoint[], range: "1D" | "1W" | "1M", now = Date.now()): ValuePoint[] {
  const span = range === "1D" ? 86_400_000 : range === "1W" ? 7 * 86_400_000 : 30 * 86_400_000;
  return points.filter((p) => now - p.t <= span);
}
