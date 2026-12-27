import { FallbackProvider, FetchRequest, JsonRpcProvider } from "ethers";

/**
 * Base mainnet RPC endpoints for onchain reads, in priority order.
 * A single public endpoint can hang or rate-limit (base-rpc.publicnode.com
 * stopped answering entirely on 2026-12-27, which left every catalog section
 * loading forever). Reads go through a FallbackProvider with per-request
 * timeouts so a dead endpoint fails over instead of stalling the UI.
 * Override the primary with NEXT_PUBLIC_BASE_RPC_URL.
 */
export const BASE_RPC_URLS: string[] = [
  process.env.NEXT_PUBLIC_BASE_RPC_URL,
  "https://mainnet.base.org",
  "https://base.drpc.org",
  "https://base-rpc.publicnode.com",
].filter((url, index, all): url is string => Boolean(url) && all.indexOf(url) === index);

export const BASE_RPC_URL = BASE_RPC_URLS[0];

export const RPC_TIMEOUT_MS = 8_000;

let fallback: FallbackProvider | null = null;

/** Shared read provider: quorum 1, first healthy endpoint wins, 8s timeouts. */
export function getBaseProvider(): FallbackProvider {
  if (!fallback) {
    fallback = new FallbackProvider(
      BASE_RPC_URLS.map((url, index) => {
        const request = new FetchRequest(url);
        request.timeout = RPC_TIMEOUT_MS;
        return {
          provider: new JsonRpcProvider(request, 8453, { staticNetwork: true }),
          priority: index + 1,
          stallTimeout: 2_500,
          weight: 1,
        };
      }),
      8453,
      { quorum: 1 }
    );
  }
  return fallback;
}

/** Reject after `ms` so loading states always resolve to data or an error. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

/** Turn an RPC failure into a short, readable message for the UI. */
export function explainRpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/could not coalesce|request limit|rate limit|-32011|too many|failed to fetch|network|timeout|timed out/i.test(raw)) {
    return "Couldn't reach Base right now (the public RPC rate-limited the read). Retry in a moment.";
  }
  return raw.length > 160 ? raw.slice(0, 160) + "…" : raw;
}

/** Confirmation wait with a bound, so a stuck receipt cannot spin forever. */
export const TX_WAIT_TIMEOUT_MS = 180_000;

export async function waitForReceipt<T extends { status: number | null; logs?: readonly { address: string; topics: readonly string[]; data: string }[] } | null>(
  tx: { wait: (confirms?: number, timeout?: number) => Promise<T> },
  label = "Transaction"
): Promise<T> {
  try {
    return await tx.wait(1, TX_WAIT_TIMEOUT_MS);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timeout/i.test(message)) {
      throw new Error(
        label + " was submitted but no receipt arrived within " +
          Math.round(TX_WAIT_TIMEOUT_MS / 1000) +
          "s. It may still confirm — check the transaction on BaseScan before retrying."
      );
    }
    throw error;
  }
}
