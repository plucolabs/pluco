/**
 * RPC error/timeout helpers with no ethers dependency, so browse
 * surfaces (catalog hook) can use them without pulling the ethers
 * chunk into first load. lib/rpc re-exports these for existing callers.
 */

/** Reject after `ms` so loading states always resolve to data or an error. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

/** Turn an RPC failure into a short, readable message for the UI. */
export function explainRpcError(err: unknown, chainName = "Base"): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/could not coalesce|request limit|rate limit|-32011|too many|failed to fetch|network|timeout|timed out/i.test(raw)) {
    return "Couldn't reach " + chainName + " right now (the public RPC rate-limited the read). Retry in a moment.";
  }
  return raw.length > 160 ? raw.slice(0, 160) + "…" : raw;
}
