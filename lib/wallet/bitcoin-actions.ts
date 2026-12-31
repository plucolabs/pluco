/**
 * mempool.space network calls for the account's Bitcoin wallet: UTXOs,
 * fee estimates and transaction broadcast. Planning and signing stay in
 * lib/wallet/bitcoin.ts (pure, unit tested); this module is the only
 * place that talks to the Bitcoin network.
 */

import { BITCOIN_EXPLORER } from "../chains.ts";
import {
  parseFeeEstimates,
  parseMempoolUtxos,
  type BitcoinFeeRates,
  type BitcoinUtxo,
} from "./bitcoin.ts";

const BITCOIN_ADDRESS_PATTERN = /^(bc1[a-zA-HJ-NP-Z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;

/** Current recommended fee rates (sat/vB) from mempool.space. */
export async function fetchBitcoinFeeRates(): Promise<BitcoinFeeRates> {
  const response = await fetch(BITCOIN_EXPLORER + "/api/v1/fees/recommended", {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error("Bitcoin fee estimates could not be read right now (mempool.space responded " + response.status + "). Try again in a moment.");
  }
  return parseFeeEstimates(await response.json());
}

/**
 * The confirmed and unconfirmed UTXOs of an address. Only confirmed
 * ones are spent by the send planner.
 */
export async function fetchBitcoinUtxos(address: string): Promise<BitcoinUtxo[]> {
  if (!BITCOIN_ADDRESS_PATTERN.test(address)) throw new Error("That is not a valid Bitcoin address.");
  const response = await fetch(BITCOIN_EXPLORER + "/api/address/" + encodeURIComponent(address) + "/utxo", {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error("Could not read your Bitcoin UTXOs from mempool.space (status " + response.status + "). Try again in a moment.");
  }
  return parseMempoolUtxos(await response.json());
}

export type BitcoinBroadcastOutcome = "rejected" | "unknown";

/**
 * Broadcast failure carrying the HTTP status and whether the outcome is
 * definite. 4xx (except 429) is the node rejecting the transaction —
 * definite, locks may be released. 429, 5xx, network/timeout and
 * unreadable replies are outcome-unknown: the transaction may have
 * been accepted, so locks stay and the caller must not blindly retry.
 */
export class BitcoinBroadcastError extends Error {
  readonly status: number | null;
  readonly outcome: BitcoinBroadcastOutcome;
  constructor(message: string, status: number | null, outcome: BitcoinBroadcastOutcome) {
    super(message);
    this.name = "BitcoinBroadcastError";
    this.status = status;
    this.outcome = outcome;
  }
}

export function bitcoinBroadcastOutcomeForStatus(status: number): BitcoinBroadcastOutcome {
  return status >= 400 && status < 500 && status !== 429 ? "rejected" : "unknown";
}

/**
 * Node replies meaning this exact transaction is already accepted:
 * in the mempool, already known, or already in the block chain.
 * That is a broadcast SUCCESS (the coins are spent), never a definite
 * rejection — treating it as rejected would release the UTXO locks
 * and invite a conflicting double-spend plan.
 */
export function isBitcoinAlreadyBroadcastMessage(text: string): boolean {
  return /already in (the )?(mempool|block ?chain)|txn-already-(in-mempool|known)|transaction already (in|known|exists)|already in block chain/i.test(text);
}

/** True when a broadcast error definitively means "not accepted". */
export function isDefiniteBitcoinBroadcastRejection(cause: unknown): boolean {
  return cause instanceof BitcoinBroadcastError && cause.outcome === "rejected";
}

/**
 * Broadcast a fully signed raw Bitcoin transaction. Returns the txid
 * mempool.space reports, verified against `expectedTxid` (the signed
 * tx's own txid) when given: a mismatch, an already-in-mempool/block
 * chain reply without an expected txid, and every other unreadable
 * outcome throw BitcoinBroadcastError outcome-unknown (locks stay);
 * already-accepted with a matching expected txid is success.
 */
export async function broadcastBitcoinTransaction(
  rawTxHex: string,
  expectedTxid?: string | null,
): Promise<string> {
  const expected = expectedTxid && /^[0-9a-fA-F]{64}$/.test(expectedTxid)
    ? expectedTxid.toLowerCase()
    : null;
  if (!/^[0-9a-fA-F]+$/.test(rawTxHex) || rawTxHex.length < 20 || rawTxHex.length % 2 !== 0) {
    throw new BitcoinBroadcastError(
      "The signed Bitcoin transaction is malformed, so nothing was broadcast.",
      null,
      "rejected",
    );
  }
  let response: Response;
  try {
    response = await fetch(BITCOIN_EXPLORER + "/api/tx", {
      method: "POST",
      headers: { "content-type": "text/plain", accept: "text/plain" },
      body: rawTxHex,
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (cause) {
    throw new BitcoinBroadcastError(
      "Bitcoin broadcast reply was lost (" +
        (cause instanceof Error ? cause.message.slice(0, 120) : "network error") +
        "), so the outcome is unknown.",
      null,
      "unknown",
    );
  }
  let text: string;
  try {
    text = (await response.text()).trim();
  } catch {
    throw new BitcoinBroadcastError(
      "mempool.space broadcast reply could not be read (status " + response.status + "), so the outcome is unknown.",
      response.status,
      "unknown",
    );
  }
  if (!response.ok) {
    if (isBitcoinAlreadyBroadcastMessage(text)) {
      // Already in mempool / block chain: success for this exact tx.
      // Without the expected txid we cannot prove it is ours, so that
      // stays outcome-unknown — never a rejection that unlocks UTXOs.
      if (expected) return expected;
      throw new BitcoinBroadcastError(
        "Bitcoin broadcast reports the transaction is already in the mempool/block chain, so the outcome is unknown (locks stay).",
        response.status,
        "unknown",
      );
    }
    const outcome = bitcoinBroadcastOutcomeForStatus(response.status);
    const detail = text ? text.slice(0, 180) : "mempool.space responded " + response.status;
    throw new BitcoinBroadcastError(
      outcome === "rejected"
        ? "Bitcoin broadcast was rejected (status " + response.status + "): " + detail
        : "Bitcoin broadcast outcome is unknown (status " + response.status + "): " + detail,
      response.status,
      outcome,
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    throw new BitcoinBroadcastError(
      "mempool.space did not return a transaction id for the broadcast (status " + response.status + "), so the outcome is unknown.",
      response.status,
      "unknown",
    );
  }
  const returnedTxid = text.toLowerCase();
  if (expected && returnedTxid !== expected) {
    // A different txid than the one signed: something was accepted but
    // it is not provably this transaction — unknown, locks stay.
    throw new BitcoinBroadcastError(
      "mempool.space returned a different transaction id (" + returnedTxid +
        ") than the signed transaction (" + expected + "), so the outcome is unknown.",
      response.status,
      "unknown",
    );
  }
  return returnedTxid;
}
