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

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ExternalLink, Loader2, RefreshCw, Send } from "lucide-react";
import { BITCOIN_EXPLORER } from "@/lib/chains";
import {
  bitcoinAddressScript,
  bitcoinFeeDrifted,
  bitcoinReviewExpired,
  bitcoinKeyMatchesAddress,
  formatBtcSats,
  isValidBitcoinAddress,
  parseBtcToSats,
  p2wpkhScript,
  planBitcoinSend,
  signBitcoinSendPlan,
  txidOf,
  type BitcoinFeeRates,
  type BitcoinSendPlan,
} from "@/lib/wallet/bitcoin";
import {
  broadcastBitcoinTransaction,
  fetchBitcoinFeeRates,
  fetchBitcoinUtxos,
  isDefiniteBitcoinBroadcastRejection,
} from "@/lib/wallet/bitcoin-actions";
import { recordWalletActivity } from "@/lib/wallet/activity";
import { isDefiniteSigningRejection, lockUtxos, lockedOutpointKeys, pruneUtxoLocks, tryLockUtxosLocked, unlockUtxos } from "@/lib/wallet/bitcoin-utxo-locks";
import { BITCOIN_CHAIN_ID } from "@/lib/chains";
import { tokenAmountUsd, usdToTokenAmount } from "@/lib/wallet/send-helpers";
import { formatTokenPrice } from "@/lib/token-prices";

type FeeSpeed = "fastest" | "halfHour" | "hour";

type ReviewedSend = {
  plan: BitcoinSendPlan;
  recipient: string;
  amountSats: bigint;
  /** When the review was taken; signing after the TTL re-reviews. */
  reviewedAt: number;
  /** Fee speed the plan was priced at; rechecked live at sign time. */
  speed: FeeSpeed;
};

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/** Which field a send error belongs to, for aria-invalid/describedby.
 * Fee/broadcast failures return null and stay a plain alert. */
function errorField(error: string | null): "recipient" | "amount" | null {
  if (!error) return null;
  if (/recipient|Bitcoin address|destination/i.test(error)) return "recipient";
  if (/amount|balance|Max|does not cover/i.test(error)) return "amount";
  return null;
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
  account,
  priceUsd,
  onLockChange,
}: {
  address: string;
  publicKey: string | null;
  signHash: (hash: string) => Promise<string>;
  unavailable?: boolean;
  onSent: () => void | Promise<void>;
  /** EVM account the local activity record is keyed to, when known. */
  account?: string;
  /** USD price per BTC when priced; enables the USD toggle. */
  priceUsd?: number | null;
  /** Reports busy/review so the asset picker can lock (remount drops state). */
  onLockChange?: (locked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [amountMode, setAmountMode] = useState<"btc" | "usd">("btc");
  const [maxBusy, setMaxBusy] = useState(false);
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
  const inFlight = useRef(false);
  const formId = useId();
  const recipientId = formId + "-recipient";
  const errorId = formId + "-error";

  const pickerLocked = busy || Boolean(review);
  useEffect(() => {
    onLockChange?.(pickerLocked);
    return () => onLockChange?.(false);
  }, [pickerLocked, onLockChange]);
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
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await reviewSendInner();
    } finally {
      inFlight.current = false;
    }
  }

  async function reviewSendInner() {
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
      const effectiveAmount = amountMode === "usd"
        ? usdToTokenAmount(amount.trim(), priceUsd, 8)
        : amount;
      if (!effectiveAmount) {
        throw new Error(priceUsd
          ? "Enter a valid USD amount."
          : "No USD price for BTC right now — enter the BTC amount.");
      }
      const amountSats = parseBtcToSats(effectiveAmount);
      let rates = feeRates;
      if (!rates) {
        rates = await fetchBitcoinFeeRates();
        setFeeRates(rates);
      }
      const feeRate = rates[speed];
      const utxos = await fetchBitcoinUtxos(address);
      pruneUtxoLocks(address, utxos);
      const plan = planBitcoinSend({
        utxos,
        lockedOutpoints: lockedOutpointKeys(address),
        recipientScript,
        changeScript: p2wpkhScript(publicKey),
        amountSats,
        feeRate,
      });
      setReview({ plan, recipient, amountSats, reviewedAt: Date.now(), speed });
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
    if (inFlight.current || busy) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setTxHash(null);
    try {
      // Review TTL + live fee recheck before anything is signed: a stale
      // review (fee spike/collapse, aged UTXO plan) must be re-reviewed
      // at current rates, never signed on old terms.
      if (bitcoinReviewExpired(review.reviewedAt, Date.now())) {
        clearReview();
        throw new Error("This review has expired. Review the send again at current fee rates — nothing was signed.");
      }
      let liveRates: BitcoinFeeRates;
      try {
        liveRates = await fetchBitcoinFeeRates();
        setFeeRates(liveRates);
      } catch {
        throw new Error("Could not recheck Bitcoin fee rates before signing, so nothing was signed. Try again in a moment.");
      }
      if (bitcoinFeeDrifted(review.plan.feeRate, liveRates[review.speed])) {
        clearReview();
        throw new Error(
          "Bitcoin fee rates moved since this review (reviewed " + review.plan.feeRate +
          " sat/vB, now " + liveRates[review.speed] + " sat/vB at this speed). " +
          "Review the send again at the current rate — nothing was signed.",
        );
      }
      // Re-check locks and lock optimistically in one synchronous step
      // immediately before signing: coins locked by another tab/flow
      // after review are caught here, and this plan's coins cannot be
      // re-planned while signing/broadcast is in flight.
      const expectedTxid = txidOf(review.plan.tx);
      const lockAttempt = await tryLockUtxosLocked(address, review.plan.tx.inputs, expectedTxid);
      if (!lockAttempt.locked) {
        throw new Error(lockAttempt.reason === "storage"
          ? "Bitcoin UTXO locks could not be stored in this browser, so signing is blocked to avoid a double-spend. Enable site storage and review a fresh send; nothing was signed."
          : lockAttempt.reason === "too-many-inputs"
            ? "This send spends too many Bitcoin inputs to lock safely. Consolidate small UTXOs or send a smaller amount; nothing was signed."
            : "This send spends Bitcoin already locked by a pending broadcast (" +
              (lockAttempt.conflict?.spentBy ?? "unknown tx") +
              "). Wait for it to confirm, then review a fresh send; nothing was signed.");
      }
      let signed: Awaited<ReturnType<typeof signBitcoinSendPlan>>;
      try {
        signed = await signBitcoinSendPlan(review.plan, publicKey, signHash);
      } catch (signError) {
        // Only a definite user rejection releases the optimistic lock.
        if (isDefiniteSigningRejection(signError)) {
          try { unlockUtxos(address, review.plan.tx.inputs, expectedTxid); } catch { /* locks remain: fail closed */ }
        }
        throw signError;
      }
      let txid: string;
      try {
        txid = await broadcastBitcoinTransaction(signed.txHex, signed.txid);
        if (txid.toLowerCase() !== signed.txid.toLowerCase()) {
          // Mismatch = outcome unknown: the catch below keeps locks.
          throw new Error("Bitcoin broadcast returned a different txid than the signed transaction, so the outcome is unknown. Check " + signed.txid + " on mempool.space before trying again.");
        }
      } catch (broadcastError) {
        if (isDefiniteBitcoinBroadcastRejection(broadcastError)) {
          // 4xx node rejection: definite, release the optimistic lock.
          try { unlockUtxos(address, review.plan.tx.inputs, signed.txid); } catch { /* locks remain: fail closed */ }
          throw broadcastError;
        }
        // 429/5xx/network: outcome unknown, locks stay.
        setTxHash(signed.txid);
        try { lockUtxos(address, review.plan.tx.inputs, signed.txid); } catch { /* broadcast already happened; activity row below records it */ }
        if (account) {
          recordWalletActivity(account, {
            kind: "bitcoin-send",
            label: "Send " + formatBtcSats(review.amountSats) + " BTC",
            chainId: BITCOIN_CHAIN_ID,
            txHash: signed.txid,
            status: "unknown",
            settlement: "Broadcast reply lost — check mempool.space.",
          });
        }
        throw new Error(
          "The Bitcoin transaction was signed, but the broadcast reply was lost, so the outcome is unknown. " +
          "Check " + signed.txid + " on mempool.space before trying again. Tx: " + signed.txid,
        );
      }
      setTxHash(txid);
      try { lockUtxos(address, review.plan.tx.inputs, txid); } catch { /* broadcast already happened; activity row below records it */ }
      if (account) {
        recordWalletActivity(account, {
          kind: "bitcoin-send",
          label: "Send " + formatBtcSats(review.amountSats) + " BTC",
          chainId: BITCOIN_CHAIN_ID,
          txHash: txid,
          settlement: "Broadcast; awaiting Bitcoin confirmation.",
        });
      }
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
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function fillMax() {
    if (maxBusy || review) return;
    setMaxBusy(true);
    setError(null);
    try {
      const [utxos, rates] = await Promise.all([
        fetchBitcoinUtxos(address),
        feeRates ? Promise.resolve(feeRates) : fetchBitcoinFeeRates(),
      ]);
      if (!feeRates) setFeeRates(rates);
      pruneUtxoLocks(address, utxos);
      const locked = lockedOutpointKeys(address);
      const confirmed = utxos.filter((utxo) => utxo.confirmed && !locked.has(utxo.txid.toLowerCase() + ":" + utxo.vout));
      const total = confirmed.reduce((sum, utxo) => sum + utxo.value, 0n);
      // Estimate: ~11 vB overhead + 68 vB/input + 31 vB/output (no change
      // output at max). The review step plans the exact fee; if the
      // estimate is short the review fails honestly before signing.
      const vsize = 11 + confirmed.length * 68 + 31;
      const fee = BigInt(Math.ceil(vsize * rates[speed]));
      const max = total > fee ? total - fee : 0n;
      if (max <= 0n) {
        setError("Confirmed balance does not cover the network fee at this speed.");
        return;
      }
      setAmountMode("btc");
      setAmount(formatBtcSats(max));
      clearReview();
    } catch (cause) {
      setError(errorText(cause, "Could not read UTXOs to compute Max."));
    } finally {
      setMaxBusy(false);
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
          <label className="grid gap-1 text-[12px] text-mute" htmlFor={recipientId}>
            Recipient Bitcoin address
            <input
              id={recipientId}
              aria-invalid={errorField(error) === "recipient" || undefined}
              aria-describedby={errorField(error) === "recipient" ? errorId : undefined}
              value={to}
              onChange={(event) => { setTo(event.target.value); clearReview(); }}
              disabled={busy}
              placeholder="bc1…"
              spellCheck={false}
              autoComplete="off"
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 font-mono text-[12px] text-paper"
            />
          </label>
          <div className="grid gap-1">
            <span className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-mute">
              <label htmlFor="btc-send-amount">Amount ({amountMode === "usd" ? "USD" : "BTC, 8 decimals"})</label>
              <span className="flex items-center gap-1">
                {priceUsd ? (
                  <>
                    <button type="button" aria-pressed={amountMode === "btc"} disabled={Boolean(review)}
                      onClick={() => { setAmountMode("btc"); setAmount(""); clearReview(); }}
                      className={"inline-flex min-h-11 items-center rounded-full border px-3 text-[11px] disabled:opacity-50 " + (amountMode === "btc" ? "border-paper bg-paper text-ink" : "border-line text-mute")}>
                      BTC
                    </button>
                    <button type="button" aria-pressed={amountMode === "usd"} disabled={Boolean(review)}
                      onClick={() => { setAmountMode("usd"); setAmount(""); clearReview(); }}
                      className={"inline-flex min-h-11 items-center rounded-full border px-3 text-[11px] disabled:opacity-50 " + (amountMode === "usd" ? "border-paper bg-paper text-ink" : "border-line text-mute")}>
                      USD
                    </button>
                  </>
                ) : null}
                <button type="button" disabled={Boolean(review) || maxBusy} onClick={() => void fillMax()}
                  className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-[11px] text-mute hover:text-paper disabled:opacity-50">
                  {maxBusy ? "…" : "Max"}
                </button>
              </span>
            </span>
            <input
              id="btc-send-amount"
              aria-invalid={errorField(error) === "amount" || undefined}
              aria-describedby={errorField(error) === "amount" ? errorId : undefined}
              value={amount}
              onChange={(event) => { setAmount(event.target.value); clearReview(); }}
              disabled={busy}
              placeholder="0.0001"
              inputMode="decimal"
              autoComplete="off"
              className="focus-ring h-11 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper"
            />
            {amountMode === "btc" && amount.trim() && tokenAmountUsd(amount, priceUsd) !== null ? (
              <span className="text-[11px] text-faint">≈ {formatTokenPrice(tokenAmountUsd(amount, priceUsd) as number)} at the current price</span>
            ) : null}
            {amountMode === "usd" && amount.trim() ? (
              <span className="text-[11px] text-faint">
                {usdToTokenAmount(amount.trim(), priceUsd, 8)
                  ? "≈ " + usdToTokenAmount(amount.trim(), priceUsd, 8) + " BTC at the current price (exact sats shown at review)"
                  : "Enter a valid USD amount."}
              </span>
            ) : null}
          </div>
          <label className="grid gap-1 text-[12px] text-mute">
            Network fee speed
            <select
              value={speed}
              disabled={busy}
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
            Only confirmed, unlocked UTXOs are spent (coins from a pending broadcast stay locked until it confirms) and the change returns to this wallet. Nothing is signed until you confirm above;
            Privy asks you to approve the exact transaction hashes.
          </p>
        </form>
      ) : null}

      {error ? <p id={errorId} role="alert" className="mt-3 max-w-[520px] break-words text-[12px] leading-5 text-gold">{error}</p> : null}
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
