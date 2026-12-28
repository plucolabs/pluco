/**
 * Pure portfolio row filtering/sorting. No React/RPC imports so it is
 * unit-testable in node. Balances that failed to read stay visible in
 * held-only mode (unknown is not zero) and sort last by value.
 */

export type PortfolioSort = "value" | "balance" | "name";

export type PortfolioRow = {
  symbol: string;
  name: string;
  /** Parsed balance, or null when the read failed / is still loading. */
  balance: number | null;
  /** USD value at the live price, or null when unpriced. */
  usd: number | null;
};

export function parseBalance(raw: string | undefined): number | null {
  if (raw === undefined || raw === "—" || raw === "…") return null;
  const value = Number(raw.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

export function isHeld(row: PortfolioRow): boolean {
  return row.balance === null || row.balance > 0;
}

export function filterSortPortfolio<T extends PortfolioRow>(
  rows: readonly T[],
  options: { heldOnly: boolean; sort: PortfolioSort }
): T[] {
  const visible = options.heldOnly ? rows.filter(isHeld) : [...rows];
  const byName = (a: T, b: T) => a.symbol.localeCompare(b.symbol);
  return visible.sort((a, b) => {
    switch (options.sort) {
      case "name":
        return byName(a, b);
      case "balance":
        return (b.balance ?? -1) - (a.balance ?? -1) || byName(a, b);
      default:
        return (b.usd ?? -1) - (a.usd ?? -1) || (b.balance ?? -1) - (a.balance ?? -1) || byName(a, b);
    }
  });
}

export const PORTFOLIO_PREFS_KEY = "pluco:portfolio-prefs:v1";

export function parsePortfolioPrefs(raw: unknown): { heldOnly: boolean; sort: PortfolioSort } {
  const fallback = { heldOnly: true, sort: "value" as PortfolioSort };
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const value = JSON.parse(raw) as { heldOnly?: unknown; sort?: unknown };
    return {
      heldOnly: typeof value.heldOnly === "boolean" ? value.heldOnly : fallback.heldOnly,
      sort: value.sort === "balance" || value.sort === "name" || value.sort === "value" ? value.sort : fallback.sort,
    };
  } catch {
    return fallback;
  }
}
