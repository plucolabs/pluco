/**
 * Typed collection-probe outcomes: a contract/function that is genuinely
 * absent (the call reverted, or returned no decodable data) is a different
 * fact from an RPC failure (the read never reached an answer). Collapsing
 * the two turns a Base outage into "no such collection" and a missing
 * optional function into "unknown". Pure and dependency-free so the
 * classification is unit-tested directly.
 */

export type ProbeResult<T> =
  | { status: "ok"; value: T }
  | { status: "absent"; error: string }
  | { status: "rpc-error"; error: string };

export type ProbeFailure = "absent" | "rpc-error";

function errorText(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (cause && typeof cause === "object") {
    const record = cause as { code?: unknown; message?: unknown; reason?: unknown; shortMessage?: unknown };
    return [record.code, record.shortMessage, record.reason, record.message]
      .filter((value): value is string => typeof value === "string")
      .join(" ");
  }
  return String(cause ?? "");
}

function errorCode(cause: unknown): string {
  if (cause && typeof cause === "object") {
    const code = (cause as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") return String(code);
  }
  return "";
}

/**
 * Classify a failed view call. Only a definitive onchain answer — the call
 * reverted (CALL_EXCEPTION / "execution reverted") or the target returned
 * data that cannot decode as the probed function (BAD_DATA, e.g. calling a
 * function an EOA or a different contract does not implement) — counts as
 * "absent". Everything else (rate limits, network, timeouts, unknown
 * provider errors) is "rpc-error": unknown, never absent.
 */
export function classifyProbeFailure(cause: unknown): ProbeFailure {
  const code = errorCode(cause);
  if (code === "CALL_EXCEPTION" || code === "BAD_DATA") return "absent";
  const text = errorText(cause);
  if (/execution reverted|call exception|missing revert data|bad_data|could not decode result data/i.test(text)) {
    return "absent";
  }
  return "rpc-error";
}

/** Wrap one probe call into a typed result instead of value-or-null. */
export async function probeCall<T>(run: () => Promise<T>): Promise<ProbeResult<T>> {
  try {
    return { status: "ok", value: await run() };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : errorText(cause) || "Read failed.";
    return classifyProbeFailure(cause) === "absent"
      ? { status: "absent", error }
      : { status: "rpc-error", error };
  }
}

export type CollectionProbeVerdict = "found" | "absent" | "unknown";

/**
 * Decide whether a collection page exists from probe outcomes.
 * - A registry row proves existence even when the token probe RPC-fails
 *   (its token fields are then unknown, not zero/absent).
 * - ERC-721 support, or a readable name plus minted supply, proves an
 *   unregistered collection.
 * - If the probe RPC-failed and nothing proved existence, the answer is
 *   "unknown" — never "absent".
 * - Only a probe that actually answered (reverts / ERC-721 = false) with
 *   no collection evidence is "absent".
 */
export function collectionProbeVerdict(input: {
  registered: boolean;
  probeRpcFailed: boolean;
  isErc721: boolean | null;
  name: string | null;
  minted: unknown;
}): CollectionProbeVerdict {
  if (input.registered) return "found";
  if (input.isErc721 === false) return "absent";
  const readableName = typeof input.name === "string" && input.name.trim() ? input.name.trim() : null;
  if (input.isErc721 === true) return "found";
  if (readableName !== null && input.minted !== null && input.minted !== undefined) return "found";
  if (input.probeRpcFailed) return "unknown";
  return "absent";
}

export type ScanStatus = "complete" | "partial" | "rpc-error" | "empty";

/**
 * Completeness of a bounded scan (owners, items, offers) where individual
 * reads can revert (absent token/function) or RPC-fail. All-RPC-failure is
 * its own status so callers never render it as an empty/absent set.
 */
export function scanStatus(input: {
  attempted: number;
  resolved: number;
  rpcFailures: number;
  capped?: boolean;
}): ScanStatus {
  if (input.attempted <= 0) return "empty";
  if (input.resolved <= 0 && input.rpcFailures >= input.attempted) return "rpc-error";
  if (input.capped || input.resolved < input.attempted) return "partial";
  return "complete";
}
