"use client";

/**
 * Wallet activity: pending/recent transactions recorded by this browser
 * (EVM sends/swaps, BTC sends), cross-chain settlement polled from
 * LI.FI /status with a bounded loop, and Bitcoin history read from
 * mempool.space. The local list is labelled as this browser's record —
 * it is not presented as a complete onchain history.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { BITCOIN_CHAIN_ID, BITCOIN_EXPLORER, chainNameForId, explorerTxUrl, isSupportedEvmChainId } from "@/lib/chains";
import { getChainProvider } from "@/lib/rpc";
import {
  activityStatusFromReceipt,
  fetchBitcoinHistory,
  fetchBitcoinTxConfirmed,
  fetchLifiStatus,
  loadWalletActivity,
  reconcilableActivity,
  updateWalletActivity,
  type BitcoinHistoryTx,
  type WalletActivity as ActivityRow,
} from "@/lib/wallet/activity";
import { formatBtc } from "@/lib/wallet/multichain";

/** Bounded settlement polling: at most this many /status reads per mount. */
const MAX_STATUS_POLLS = 12;
const STATUS_POLL_MS = 15_000;

function statusLabel(row: ActivityRow): string {
  if (row.status === "pending") {
    return row.toChainId && row.toChainId !== row.chainId
      ? "Pending settlement to " + chainNameForId(row.toChainId)
      : "Pending";
  }
  if (row.status === "confirmed") return "Confirmed";
  if (row.status === "failed") return "Failed";
  return "Outcome unknown — check the explorer";
}

export function WalletActivity() {
  const { account, bitcoinAddress, isEmbeddedWallet } = useWallet();
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [btcHistory, setBtcHistory] = useState<
    { state: "idle" | "loading" | "ready" | "failed"; txs?: BitcoinHistoryTx[]; error?: string }
  >({ state: "idle" });
  const polls = useRef(0);

  const reload = useCallback(() => {
    setRows(account ? loadWalletActivity(account) : []);
  }, [account]);

  useEffect(() => {
    queueMicrotask(reload);
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);

  // Pending reconciliation, bounded per mount: EVM rows poll their
  // receipt, BTC rows poll mempool confirmation, cross-chain swaps
  // also poll LI.FI /status. A row only settles on evidence — a
  // missing receipt/tx stays pending/unknown, never "failed".
  useEffect(() => {
    if (!account) return;
    const pending = reconcilableActivity(rows);
    if (!pending.length || polls.current >= MAX_STATUS_POLLS) return;
    let live = true;
    const timer = window.setTimeout(() => {
      if (!live || document.visibilityState === "hidden") return;
      polls.current += 1;
      void (async () => {
        for (const entry of pending) {
          try {
            if (entry.chainId === BITCOIN_CHAIN_ID) {
              const confirmed = await fetchBitcoinTxConfirmed(entry.txHash);
              if (!live) return;
              if (confirmed === true && entry.kind !== "swap") {
                updateWalletActivity(account, entry.chainId, entry.txHash, {
                  status: "confirmed",
                  settlement: "Confirmed on Bitcoin (mempool.space).",
                });
                continue;
              }
              if (confirmed === true && entry.kind === "swap") {
                // Source confirmed; settlement still needs LI.FI below.
              } else {
                continue;
              }
            } else if (isSupportedEvmChainId(entry.chainId)) {
              const receipt = await getChainProvider(entry.chainId)
                .getTransactionReceipt(entry.txHash)
                .catch(() => null);
              if (!live) return;
              const settled = activityStatusFromReceipt(receipt);
              const crossChain = entry.kind === "swap" &&
                typeof entry.toChainId === "number" && entry.toChainId !== entry.chainId;
              if (settled === "failed" || (settled === "confirmed" && !crossChain)) {
                updateWalletActivity(account, entry.chainId, entry.txHash, { status: settled });
                continue;
              }
              if (!crossChain) continue;
            } else {
              continue;
            }
            // Cross-chain swap: LI.FI /status decides settlement.
            const settlement = await fetchLifiStatus(entry);
            if (!live) return;
            if (settlement.settled) {
              updateWalletActivity(account, entry.chainId, entry.txHash, {
                status: "confirmed",
                settlement: "LI.FI reports DONE" +
                  (settlement.receivingTxHash ? " · receiving tx " + settlement.receivingTxHash : ""),
              });
            } else if (settlement.failed) {
              updateWalletActivity(account, entry.chainId, entry.txHash, {
                status: "failed",
                settlement: "LI.FI reports FAILED" + (settlement.substatus ? " (" + settlement.substatus + ")" : ""),
              });
            } else {
              updateWalletActivity(account, entry.chainId, entry.txHash, {
                settlement: "LI.FI status: " + settlement.status +
                  (settlement.substatus ? " (" + settlement.substatus + ")" : ""),
              });
            }
          } catch {
            // A failed status read leaves the row pending; the bounded
            // loop tries again until its cap, then stops honestly.
          }
        }
        if (live) reload();
      })();
    }, polls.current === 0 ? 1_500 : STATUS_POLL_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [account, rows, reload]);

  const loadBtcHistory = useCallback(async () => {
    if (!bitcoinAddress || !isEmbeddedWallet) {
      setBtcHistory({ state: "idle" });
      return;
    }
    setBtcHistory({ state: "loading" });
    try {
      const txs = await fetchBitcoinHistory(bitcoinAddress);
      setBtcHistory({ state: "ready", txs });
    } catch (cause) {
      setBtcHistory({
        state: "failed",
        error: cause instanceof Error ? cause.message : "Could not read Bitcoin history right now.",
      });
    }
  }, [bitcoinAddress, isEmbeddedWallet]);

  useEffect(() => {
    queueMicrotask(() => void loadBtcHistory());
  }, [loadBtcHistory]);

  if (!account) return null;

  const pendingCount = rows.filter((row) => row.status === "pending").length;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold text-paper">Activity</h2>
        <button
          type="button"
          onClick={() => { polls.current = 0; reload(); void loadBtcHistory(); }}
          className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px]"
        >
          <RefreshCw size={13} aria-hidden="true" /> Refresh activity
        </button>
      </div>
      <p className="mt-1.5 text-[12px] leading-6 text-mute">
        Transactions submitted from this browser{pendingCount ? " · " + pendingCount + " pending" : ""}.
        Pending rows reconcile against chain receipts, Bitcoin confirmation and LI.FI settlement.
        This local record is not a complete
        onchain history — the explorer links show the chain&apos;s own record.
      </p>

      {rows.length ? (
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-ink px-4">
          {rows.slice(0, 25).map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0">
                <span className="block text-[12.5px] text-paper">{row.label}</span>
                <span className="block text-[11px] leading-5 text-mute">
                  {statusLabel(row)} · {chainNameForId(row.chainId)} ·{" "}
                  {new Date(row.at).toLocaleString()}
                </span>
                {row.settlement ? (
                  <span className="block break-all text-[11px] leading-5 text-faint">{row.settlement}</span>
                ) : null}
              </span>
              <a
                href={explorerTxUrl(row.chainId, row.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper"
              >
                Explorer <ExternalLink size={12} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-[12px] leading-6 text-mute">
          No transactions submitted from this browser yet. Sends and swaps you make here will appear with their
          pending/confirmed state.
        </p>
      )}
      {rows.length > 25 ? (
        <p className="mt-2 text-[11px] text-faint">Showing the 25 most recent of {rows.length} recorded here.</p>
      ) : null}

      {isEmbeddedWallet && bitcoinAddress ? (
        <div className="mt-6 border-t border-line pt-4">
          <h3 className="text-[13px] font-semibold text-paper">Bitcoin history</h3>
          <p className="mt-1 text-[11px] leading-5 text-mute">
            Read from mempool.space for this wallet&apos;s Bitcoin address (most recent first, capped).
          </p>
          {btcHistory.state === "loading" ? (
            <p role="status" className="mt-2 flex items-center gap-2 text-[12px] text-mute">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading Bitcoin history…
            </p>
          ) : btcHistory.state === "failed" ? (
            <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{btcHistory.error}</p>
          ) : btcHistory.state === "ready" && btcHistory.txs?.length ? (
            <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-ink px-4">
              {btcHistory.txs.map((tx) => (
                <li key={tx.txid} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="min-w-0">
                    <span className="num block text-[12.5px] text-paper">
                      {tx.netSats === null
                        ? "Amount unknown"
                        : (tx.netSats > 0n ? "+" : "") + formatBtc(tx.netSats) + " BTC"}
                    </span>
                    <span className="block text-[11px] leading-5 text-mute">
                      {tx.confirmed ? "Confirmed" : "Unconfirmed (mempool)"}
                      {tx.blockTime ? " · " + new Date(tx.blockTime * 1000).toLocaleString() : ""}
                      {tx.feeSats !== null ? " · fee " + tx.feeSats.toString() + " sats" : ""}
                    </span>
                  </span>
                  <a
                    href={BITCOIN_EXPLORER + "/tx/" + tx.txid}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper"
                  >
                    Mempool.space <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          ) : btcHistory.state === "ready" ? (
            <p className="mt-2 text-[12px] text-mute">No Bitcoin transactions for this address yet.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
