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

/**
 * Broadcast a fully signed raw Bitcoin transaction. Returns the txid
 * mempool.space reports. A rejection carries the node's own error text
 * (never a silent success), and an unreadable reply throws so the caller
 * treats the outcome as unknown instead of retrying.
 */
export async function broadcastBitcoinTransaction(rawTxHex: string): Promise<string> {
  if (!/^[0-9a-fA-F]+$/.test(rawTxHex) || rawTxHex.length < 20 || rawTxHex.length % 2 !== 0) {
    throw new Error("The signed Bitcoin transaction is malformed, so nothing was broadcast.");
  }
  const response = await fetch(BITCOIN_EXPLORER + "/api/tx", {
    method: "POST",
    headers: { "content-type": "text/plain", accept: "text/plain" },
    body: rawTxHex,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const text = (await response.text()).trim();
  if (!response.ok) {
    const detail = text ? text.slice(0, 180) : "mempool.space responded " + response.status;
    throw new Error("Bitcoin broadcast was rejected: " + detail);
  }
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    throw new Error("mempool.space did not return a transaction id for the broadcast, so the outcome is unknown.");
  }
  return text.toLowerCase();
}
