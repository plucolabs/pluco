"use client";

/**
 * Send BTC out of the account's Bitcoin wallet (Privy bitcoin-segwit,
 * native SegWit P2WPKH).
 *
 * Flow: enter a mainnet Bitcoin address and amount, review a transaction
 * planned from confirmed UTXOs at the selected mempool.space fee rate
 * (exact network fee and change are shown), confirm, then Privy raw-signs
 * each BIP143 sighash and the signed raw transaction is broadcast through
 * mempool.space. Nothing is signed before the confirmation step, and the
 * reviewed transaction is the exact one signed.
 */

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, RefreshCw, Send } from "lucide-react";
import { BITCOIN_EXPLORER } from "@/lib/chains";
import {
  bitcoinAddressScript,
  bitcoinKeyMatchesAddress,
  formatBtcSats,
  isValidBitcoinAddress,
  parseBtcToSats,
  p2wpkhScript,
  planBitcoinSend,
  signBitcoinSendPlan,
  type BitcoinFeeRates,
  type BitcoinSendPlan,
} from "@/lib/wallet/bitcoin";
import {
  broadcastBitcoinTransaction,
  fetchBitcoinFeeRates,
  fetchBitcoinUtxos,
} from "@/lib/wallet/bitcoin-actions";

type FeeSpeed = "fastest" | "halfHour" | "hour";

type ReviewedSend = {
  plan: BitcoinSendPlan;
  recipient: string;
  amountSats: bigint;
};

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function feesLine(rates: BitcoinFeeRates): string {
  return "fastest " + rates.fastest + ", half hour " + rates.halfHour + ", hour " + rates.hour + " sat/vB";
}

export function BitcoinSend({
  address,
  publicKey,
  signHash,
  unavailable = false,
  onSent,
}: {
  address: string;
  publicKey: string | null;
  signHash: (hash: string) => Promise<string>;
  unavailable?: boolean;
  onSent: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [speed, setSpeed] = useState<FeeSpeed>("halfHour");
  const [feeRates, setFeeRates] = useState<BitcoinFeeRates | null>(null);
  const [loadingFees, setLoadingFees] = useState(false);
  const [feesAttempted, setFeesAttempted] = useState(false);
  const [review, setReview] = useState<ReviewedSend | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const keyReady = Boolean(publicKey && bitcoinKeyMatchesAddress(publicKey, address));
  const usable = keyReady && !unavailable;

  const loadFees = useCallback(async () => {
    setLoadingFees(true);
    setFeesAttempted(true);
    try {
      const rates = await fetchBitcoinFeeRates();
      setFeeRates(rates);
      setError((current) => (current && /fee estimates could not be read/i.test(current) ? null : current));
    } catch (cause) {
      setFeeRates(null);
      setError(errorText(cause, "Could not read Bitcoin fee estimates right now."));
    } finally {
      setLoadingFees(false);
    }
  }, []);

  useEffect(() => {
    if (open && !feeRates && !loadingFees && !feesAttempted) {
      queueMicrotask(() => void loadFees());
    }
  }, [open, feeRates, loadingFees, feesAttempted, loadFees]);

  function clearReview() {
    setReview(null);
    setConfirmed(false);
  }

  async function reviewSend() {
    if (!publicKey || !bitcoinKeyMatchesAddress(publicKey, address)) {
      setError("Bitcoin sending is unavailable for this wallet right now (no matching signing key on the account).");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setTxHash(null);
    setReview(null);
    setConfirmed(false);
    try {
      const recipient = to.trim();
      if (!isValidBitcoinAddress(recipient)) {
        throw new Error("Enter a valid mainnet Bitcoin address (bc1…, 1… or 3…). Testnet and unsupported address types are not accepted.");
      }
      if (recipient.toLowerCase() === address.toLowerCase()) {
        throw new Error("That recipient is this same wallet. Enter a different destination address.");
      }
      const recipientScript = bitcoinAddressScript(recipient);
      const amountSats = parseBtcToSats(amount);
      let rates = feeRates;
      if (!rates) {
        rates = await fetchBitcoinFeeRates();
        setFeeRates(rates);
      }
      const feeRate = rates[speed];
      const utxos = await fetchBitcoinUtxos(address);
      const plan = planBitcoinSend({
        utxos,
        recipientScript,
        changeScript: p2wpkhScript(publicKey),
        amountSats,
        feeRate,
      });
      setReview({ plan, recipient, amountSats });
    } catch (cause) {
      setError(errorText(cause, "Could not prepare the Bitcoin transaction. Nothing was sent."));
    } finally {
      setBusy(false);
    }
  }

  async function sendReviewed() {
    if (!review || !confirmed || !publicKey) {
      setError("Review the transfer and confirm it before sending.");
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setTxHash(null);
    try {
      const signed = await signBitcoinSendPlan(review.plan, publicKey, signHash);
      let txid: string;
      try {
        txid = await broadcastBitcoinTransaction(signed.txHex);
      } catch (broadcastError) {
        const message = errorText(broadcastError, "Bitcoin broadcast failed.");
        if (/rejected/i.test(message)) throw broadcastError;
        setTxHash(signed.txid);
        throw new Error(
          "The Bitcoin transaction was signed, but the broadcast reply was lost, so the outcome is unknown. " +
          "Check " + signed.txid + " on mempool.space before trying again. Tx: " + signed.txid,
        );
      }
      setTxHash(txid);
      setNotice("Bitcoin transaction broadcast. Your balance updates after the network confirms it.");
      setReview(null);
      setConfirmed(false);
      setAmount("");
      setTo("");
      await onSent();
    } catch (cause) {
      const message = errorText(cause, "The Bitcoin transfer did not go through. Nothing was sent.");
      if (/reject|cancel|denied|exited|closed/i.test(message) && !/broadcast|outcome/i.test(message)) {
        setError("Signature cancelled in your wallet. Nothing was sent.");
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => { setOpen((value) => !value); setError(null); }}
          className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px]"
        >
          <Send size={13} aria-hidden="true" /> {open ? "Close send" : "Send BTC"}
        </button>
        {feeRates && open ? (
          <button
            type="button"
            onClick={() => void loadFees()}
            disabled={loadingFees}
            className="inline-flex min-h-11 items-center gap-1.5 text-[11px] text-mute hover:text-paper disabled:opacity-50"
          >
            <RefreshCw size={12} aria-hidden="true" className={loadingFees ? "animate-spin" : undefined} /> Refresh fee estimates
          </button>
        ) : null}
      </div>

      {!usable ? (
        <p role="status" className="mt-3 max-w-[520px] rounded-lg border border-line bg-ink px-3 py-2 text-[12px] leading-5 text-body">
          {unavailable
            ? "Bitcoin actions are unavailable right now: the sign-in project does not have Bitcoin extended-chain wallets enabled for this account. Your EVM Wallet's other assets are unaffected."
            : "Bitcoin sending is unavailable for this wallet right now because its signing key is not available on the account. Nothing can be sent; your BTC stays at this address."}
        </p>
      ) : null}

      {open && usable ? (
        <form
          className="mt-4 grid max-w-[480px] gap-3"
          onSubmit={(event) => { event.preventDefault(); if (!review) void reviewSend(); }}
        >
          <label className="grid gap-1 text-[12px] text-mute">
            Recipient Bitcoin address
            <input
              value={to}
              onChange={(event) => { setTo(event.target.value); clearReview(); }}
              placeholder="bc1…"
              spellCheck={false}
              autoComplete="off"
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
            />
          </label>
          <label className="grid gap-1 text-[12px] text-mute">
            Amount (BTC, 8 decimals)
            <input
              value={amount}
              onChange={(event) => { setAmount(event.target.value); clearReview(); }}
              placeholder="0.0001"
              inputMode="decimal"
              autoComplete="off"
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
            />
          </label>
          <label className="grid gap-1 text-[12px] text-mute">
            Network fee speed
            <select
              value={speed}
              onChange={(event) => { setSpeed(event.target.value as FeeSpeed); clearReview(); }}
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
            >
              <option value="fastest">Fastest{feeRates ? " · " + feeRates.fastest + " sat/vB" : ""}</option>
              <option value="halfHour">Half hour{feeRates ? " · " + feeRates.halfHour + " sat/vB" : ""}</option>
              <option value="hour">Hour{feeRates ? " · " + feeRates.hour + " sat/vB" : ""}</option>
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy || loadingFees || Boolean(review)}
              className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
            >
              {busy && !review ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
              Review send
            </button>
            <span className="text-[11px] text-faint">
              {feeRates
                ? "Fee estimates from mempool.space · " + feesLine(feeRates)
                : loadingFees ? "Loading fee estimates…" : "Fee estimates load when you open this form."}
            </span>
          </div>

          {review ? (
            <div className="rounded-xl border border-line bg-ink p-4 text-[12.5px] leading-6 text-body">
              <p>
                You are sending <strong className="text-paper">{formatBtcSats(review.amountSats)} BTC</strong>{" "}
                ({review.amountSats.toString()} sats) to{" "}
                <span className="break-all font-mono text-paper">{review.recipient}</span>.
              </p>
              <p className="mt-1">
                Network fee: <strong className="text-paper">{formatBtcSats(review.plan.feeSats)} BTC</strong>{" "}
                ({review.plan.feeSats.toString()} sats at {review.plan.feeRate} sat/vB, estimated {review.plan.vsize} vB).
              </p>
              <p className="mt-1">
                {review.plan.changeSats > 0n
                  ? "Change back to this wallet: " + formatBtcSats(review.plan.changeSats) + " BTC."
                  : "No change output: the remainder above the target fee goes to the miner."}
              </p>
              <p className="mt-1">
                Total debited: <strong className="text-paper">{formatBtcSats(review.plan.amountSats + review.plan.feeSats)} BTC</strong>{" "}
                from {review.plan.tx.inputs.length} input{review.plan.tx.inputs.length === 1 ? "" : "s"}.
              </p>
            </div>
          ) : null}

          {review ? (
            <>
              <label className="flex min-h-11 cursor-pointer items-start gap-2 py-1 text-[12.5px] leading-6 text-body">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
                I checked the recipient address, the amount and the network fee. Bitcoin transfers cannot be reversed.
              </label>
              <button
                type="button"
                disabled={busy || !confirmed}
                onClick={() => void sendReviewed()}
                className="btn inline-flex min-h-11 w-fit items-center gap-1.5 text-[12px] disabled:opacity-50"
              >
                {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
                Send {formatBtcSats(review.amountSats)} BTC
              </button>
            </>
          ) : null}

          <p className="text-[11px] leading-5 text-faint">
            Only confirmed UTXOs are spent and the change returns to this wallet. Nothing is signed until you confirm above;
            Privy asks you to approve the exact transaction hashes.
          </p>
        </form>
      ) : null}

      {error ? <p role="alert" className="mt-3 max-w-[520px] break-words text-[12px] leading-5 text-gold">{error}</p> : null}
      {notice ? (
        <p role="status" className="mt-3 max-w-[520px] break-words text-[12px] leading-5 text-body">
          {notice}
          {txHash ? (
            <a
              href={BITCOIN_EXPLORER + "/tx/" + txHash}
              target="_blank"
              rel="noreferrer"
              className="ml-2 inline-flex min-h-11 items-center gap-1 underline underline-offset-4"
            >
              View transaction <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
      {!notice && txHash ? (
        <p className="mt-3 text-[12px] leading-5 text-body">
          <a
            href={BITCOIN_EXPLORER + "/tx/" + txHash}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4"
          >
            View transaction {txHash.slice(0, 12)}… <ExternalLink size={12} aria-hidden="true" />
          </a>
        </p>
      ) : null}
    </div>
  );
}

export default BitcoinSend;
