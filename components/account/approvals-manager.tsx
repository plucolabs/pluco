"use client";

/**
 * Approvals manager: token allowances and NFT operator approvals for
 * known spenders only (LI.FI diamond/Permit2/Permit2 proxy per chain,
 * PLUCO marketplace on Base), scanned with Multicall3 and revocable
 * through the guarded revoke flows with confirmation. The scan scope
 * is stated plainly — unknown spenders cannot be enumerated onchain,
 * so this never claims to be every approval the wallet has granted.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserProvider, type Eip1193Provider } from "ethers";
import { ExternalLink, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { EVM_CHAINS, chainNameForId, explorerAddressUrl } from "@/lib/chains";
import { loadChainConfig } from "@/lib/chain-config";
import { assertChainAndAccount, classifyTxError } from "@/lib/tx-errors";
import { revokeAllowance } from "@/lib/wallet/assets";
import {
  formatAllowance,
  formatPermit2Amount,
  knownSpendersFor,
  loadDiscoveredApprovals,
  mergeDiscoveredApprovals,
  permit2ExpirationLabel,
  revokeNftOperator,
  revokePermit2Allowance,
  saveDiscoveredApprovals,
  scanNftOperatorApprovals,
  scanPermit2Approvals,
  scanTokenApprovals,
  type NftOperatorApproval,
  type Permit2Approval,
  type TokenApproval,
} from "@/lib/wallet/approvals";
import { loadCustomTokens } from "@/lib/wallet/custom-tokens";
import { recordWalletActivity, updateWalletActivity } from "@/lib/wallet/activity";
import { readAllRegistry } from "@/lib/onchain";

type ScanState =
  | { state: "idle" }
  | { state: "loading"; account: string }
  | {
      state: "ready";
      /** Account this scan belongs to; never rendered/revoked for another. */
      account: string;
      tokens: TokenApproval[];
      permit2: Permit2Approval[];
      nftOperators: NftOperatorApproval[];
      failedChains: string[];
      nftScanNote: string | null;
      at: number;
    }
  | { state: "failed"; account: string; error: string };

export function ApprovalsManager() {
  const { account, provider, chainId, switchChain } = useWallet();
  const [scan, setScan] = useState<ScanState>({ state: "idle" });
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);

  const runScan = useCallback(async () => {
    if (!account) {
      setScan({ state: "idle" });
      return;
    }
    const scannedAccount = account;
    const current = ++generation.current;
    setScan({ state: "loading", account: scannedAccount });
    try {
      const config = await loadChainConfig();
      const marketplace = { marketplace: config.marketplace, legacyMarketplace: config.legacyMarketplace, unifiedMarketplace: config.unifiedMarketplace };
      const custom = loadCustomTokens(account);
      const discovered = loadDiscoveredApprovals(account);
      const failedChains: string[] = [];
      const perChain = await Promise.all(EVM_CHAINS.map(async (chain) => {
        try {
          return await scanTokenApprovals(account, chain.chainId, marketplace, custom, discovered.tokens);
        } catch {
          failedChains.push(chain.name);
          return [] as TokenApproval[];
        }
      }));
      const permit2PerChain = await Promise.all(EVM_CHAINS.map(async (chain) => {
        try {
          return await scanPermit2Approvals(account, chain.chainId, custom, discovered.permit2);
        } catch {
          if (!failedChains.includes(chain.name)) failedChains.push(chain.name);
          return [] as Permit2Approval[];
        }
      }));
      let nftOperators: NftOperatorApproval[] = [];
      let nftScanNote: string | null = null;
      try {
        const registry = await readAllRegistry();
        if (registry.configured && !registry.error) {
          const operators = knownSpendersFor(8453, marketplace)
            .filter((spender) => /marketplace/i.test(spender.label));
          nftOperators = await scanNftOperatorApprovals(
            account,
            registry.data.map((row) => ({ address: row.address, name: row.name })),
            operators,
            48,
            discovered.nfts,
          );
          if (registry.data.length > 48) {
            nftScanNote = "NFT operator scan covered the first 48 registered collections of " +
              registry.data.length + ".";
          }
        } else {
          nftScanNote = "NFT operator approvals could not be scanned (collection registry unavailable).";
          if (discovered.nfts.length) {
            nftOperators = await scanNftOperatorApprovals(account, [], [], 48, discovered.nfts)
              .catch(() => [] as NftOperatorApproval[]);
          }
        }
      } catch {
        nftScanNote = "NFT operator approvals could not be scanned right now.";
      }
      if (generation.current !== current) return;
      // Persist every active pair found, prune pairs re-read as zero,
      // so future scans keep covering them (see approvals.ts).
      saveDiscoveredApprovals(account, mergeDiscoveredApprovals(discovered, {
        tokens: perChain.flat(),
        permit2: permit2PerChain.flat(),
        nfts: nftOperators,
      }));
      setScan({
        state: "ready",
        account: scannedAccount,
        tokens: perChain.flat(),
        permit2: permit2PerChain.flat(),
        nftOperators,
        failedChains,
        nftScanNote,
        at: Date.now(),
      });
    } catch (cause) {
      if (generation.current !== current) return;
      setScan({
        state: "failed",
        account: scannedAccount,
        error: cause instanceof Error ? cause.message : "Could not scan approvals right now.",
      });
    }
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => void runScan());
  }, [runScan]);

  // Account switch: drop the previous account's confirm/notice/failure
  // and invalidate any in-flight scan, so its rows can never be shown
  // or revoked under the new account.
  const scanAccountRef = useRef<string | null>(null);
  useEffect(() => {
    if (scanAccountRef.current === account) return;
    scanAccountRef.current = account;
    generation.current += 1;
    setConfirmKey(null);
    setNotice(null);
    setFailure(null);
    setScan(account ? { state: "loading", account } : { state: "idle" });
  }, [account]);

  async function signerFor(targetChainId: number) {
    if (!account || !provider) throw new Error("Connect your wallet first.");
    if (chainId !== targetChainId) await switchChain(targetChainId);
    const browser = new BrowserProvider(provider as unknown as Eip1193Provider);
    const signer = await browser.getSigner();
    const assertNow = async () => {
      const [network, address] = await Promise.all([browser.getNetwork(), signer.getAddress()]);
      assertChainAndAccount(network.chainId, address, account, targetChainId, chainNameForId(targetChainId));
    };
    await assertNow();
    return { signer, assertNow };
  }

  async function revokeToken(row: TokenApproval) {
    if (!account || inFlight.current) return;
    const key = "token:" + row.chainId + ":" + row.tokenAddress + ":" + row.spender;
    inFlight.current = true;
    setBusyKey(key);
    setNotice(null);
    setFailure(null);
    try {
      const { signer, assertNow } = await signerFor(row.chainId);
      const chain = EVM_CHAINS.find((item) => item.chainId === row.chainId);
      const result = await revokeAllowance({
        signer,
        account,
        tokenAddress: row.tokenAddress,
        spender: row.spender,
        chainId: row.chainId,
        chainName: chainNameForId(row.chainId),
        nativeSymbol: chain?.nativeSymbol,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          recordWalletActivity(account, {
            kind: "approval-revoke",
            label: "Revoke " + row.symbol + " allowance for " + row.spenderLabel + " on " + chainNameForId(row.chainId),
            chainId: row.chainId,
            txHash: hash,
          });
        },
      });
      if (result.txHash) {
        updateWalletActivity(account, row.chainId, result.txHash, { status: "confirmed" });
      }
      setNotice(result.txHash
        ? row.symbol + " allowance for " + row.spenderLabel + " revoked and re-read as zero on " + chainNameForId(row.chainId) + "."
        : "No " + row.symbol + " allowance remains for " + row.spenderLabel + " — nothing to revoke.");
      setConfirmKey(null);
      await runScan();
    } catch (cause) {
      const classified = classifyTxError(cause, "The revoke did not go through.");
      if (classified.txHash) {
        updateWalletActivity(account, row.chainId, classified.txHash, {
          status: classified.kind === "receipt-timeout" ? "unknown" : "failed",
        });
      }
      setFailure(classified.kind === "rejected"
        ? "Signature cancelled in your wallet. The allowance is unchanged."
        : classified.message);
    } finally {
      inFlight.current = false;
      setBusyKey(null);
    }
  }

  async function revokeOperator(row: NftOperatorApproval) {
    if (!account || inFlight.current) return;
    const key = "nft:" + row.collection + ":" + row.operator;
    inFlight.current = true;
    setBusyKey(key);
    setNotice(null);
    setFailure(null);
    try {
      const { signer, assertNow } = await signerFor(8453);
      const result = await revokeNftOperator({
        signer,
        account,
        collection: row.collection,
        operator: row.operator,
        chainId: 8453,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          recordWalletActivity(account, {
            kind: "approval-revoke",
            label: "Revoke " + row.operatorLabel + " operator approval for " + row.collectionName,
            chainId: 8453,
            txHash: hash,
          });
        },
      });
      if (result.txHash) updateWalletActivity(account, 8453, result.txHash, { status: "confirmed" });
      setNotice(result.txHash
        ? row.operatorLabel + " can no longer transfer your " + row.collectionName + " NFTs."
        : "No operator approval remains for " + row.collectionName + " — nothing to revoke.");
      setConfirmKey(null);
      await runScan();
    } catch (cause) {
      const classified = classifyTxError(cause, "The revoke did not go through.");
      if (classified.txHash) {
        updateWalletActivity(account, 8453, classified.txHash, {
          status: classified.kind === "receipt-timeout" ? "unknown" : "failed",
        });
      }
      setFailure(classified.kind === "rejected"
        ? "Signature cancelled in your wallet. The approval is unchanged."
        : classified.message);
    } finally {
      inFlight.current = false;
      setBusyKey(null);
    }
  }

  async function revokePermit2(row: Permit2Approval) {
    if (!account || inFlight.current) return;
    const key = "permit2:" + row.chainId + ":" + row.tokenAddress + ":" + row.spender;
    inFlight.current = true;
    setBusyKey(key);
    setNotice(null);
    setFailure(null);
    try {
      const { signer, assertNow } = await signerFor(row.chainId);
      const chain = EVM_CHAINS.find((item) => item.chainId === row.chainId);
      const result = await revokePermit2Allowance({
        signer,
        account,
        chainId: row.chainId,
        tokenAddress: row.tokenAddress,
        spender: row.spender,
        chainName: chainNameForId(row.chainId),
        nativeSymbol: chain?.nativeSymbol,
        assertBeforeSign: assertNow,
        onSubmitted: (hash) => {
          recordWalletActivity(account, {
            kind: "approval-revoke",
            label: "Revoke Permit2 " + row.symbol + " allowance for " + row.spenderLabel + " on " + chainNameForId(row.chainId),
            chainId: row.chainId,
            txHash: hash,
          });
        },
      });
      if (result.txHash) updateWalletActivity(account, row.chainId, result.txHash, { status: "confirmed" });
      setNotice(result.txHash
        ? "Permit2 " + row.symbol + " allowance for " + row.spenderLabel + " revoked and re-read as zero on " + chainNameForId(row.chainId) + "."
        : "No Permit2 " + row.symbol + " allowance remains for " + row.spenderLabel + " — nothing to revoke.");
      setConfirmKey(null);
      await runScan();
    } catch (cause) {
      const classified = classifyTxError(cause, "The revoke did not go through.");
      if (classified.txHash) {
        updateWalletActivity(account, row.chainId, classified.txHash, {
          status: classified.kind === "receipt-timeout" ? "unknown" : "failed",
        });
      }
      setFailure(classified.kind === "rejected"
        ? "Signature cancelled in your wallet. The Permit2 allowance is unchanged."
        : classified.message);
    } finally {
      inFlight.current = false;
      setBusyKey(null);
    }
  }

  if (!account) return null;
  // A scan is bound to the account it scanned: rows from a previous
  // account are treated as still loading, never displayed or revocable.
  const boundScan: ScanState =
    scan.state !== "idle" && scan.account.toLowerCase() !== account.toLowerCase()
      ? { state: "loading", account }
      : scan;

  const activeTokens = boundScan.state === "ready"
    ? boundScan.tokens.filter((row) => row.allowance !== null && row.allowance > 0n)
    : [];
  const unknownTokens = boundScan.state === "ready"
    ? boundScan.tokens.filter((row) => row.allowance === null).length +
      boundScan.permit2.filter((row) => row.amount === null).length
    : 0;
  const activePermit2 = boundScan.state === "ready"
    ? boundScan.permit2.filter((row) => row.amount !== null && row.amount > 0n)
    : [];
  const activeOperators = boundScan.state === "ready"
    ? boundScan.nftOperators.filter((row) => row.approved === true)
    : [];
  const unknownOperators = boundScan.state === "ready"
    ? boundScan.nftOperators.filter((row) => row.approved === null).length
    : 0;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[16px] font-semibold text-paper">
          <ShieldCheck size={16} aria-hidden="true" /> Approvals
        </h2>
        <button
          type="button"
          onClick={() => void runScan()}
          disabled={boundScan.state === "loading"}
          className="btn-secondary inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" className={boundScan.state === "loading" ? "animate-spin" : undefined} />
          Rescan approvals
        </button>
      </div>
      <p className="mt-1.5 text-[12px] leading-6 text-mute">
        Scan scope: known spenders only — the LI.FI diamond, Permit2 and Permit2 proxy on each supported chain,
        plus the PLUCO marketplace on Base — against tracked and imported tokens, Permit2-internal
        allowances for the LI.FI diamond/proxy, and marketplace operator approvals for registered NFT
        collections. Approvals this browser has discovered before are remembered per account and
        re-checked on every boundScan. Approvals granted to other contracts cannot be enumerated
        onchain and are not shown here.
      </p>

      {boundScan.state === "loading" || boundScan.state === "idle" ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[12px] text-mute">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Scanning allowances across chains…
        </p>
      ) : boundScan.state === "failed" ? (
        <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{boundScan.error}</p>
      ) : (
        <>
          {boundScan.failedChains.length ? (
            <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">
              Could not scan {boundScan.failedChains.join(", ")} — approvals there are unknown, not zero.
            </p>
          ) : null}
          {unknownTokens || unknownOperators ? (
            <p className="mt-2 text-[11px] leading-5 text-mute">
              {unknownTokens + unknownOperators} approval read(s) failed and are unknown, not zero.
            </p>
          ) : null}
          {boundScan.nftScanNote ? <p className="mt-2 text-[11px] leading-5 text-mute">{boundScan.nftScanNote}</p> : null}

          {activeTokens.length ? (
            <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-ink px-4">
              {activeTokens.map((row) => {
                const key = "token:" + row.chainId + ":" + row.tokenAddress + ":" + row.spender;
                return (
                  <li key={key} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-paper">
                          {formatAllowance(row.allowance as bigint, row.decimals, row.symbol)} · {chainNameForId(row.chainId)}
                        </span>
                        <span className="block break-all text-[11px] leading-5 text-mute">
                          Spender: {row.spenderLabel} · {row.spender}
                        </span>
                      </span>
                      {confirmKey === key ? (
                        <span className="flex shrink-0 flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void revokeToken(row)}
                            className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
                          >
                            {busyKey === key ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
                            Confirm revoke
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => setConfirmKey(null)}
                            className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50"
                          >
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => setConfirmKey(key)}
                          className="btn-secondary inline-flex min-h-11 shrink-0 items-center text-[12px] disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                    {confirmKey === key ? (
                      <p className="mt-2 text-[11px] leading-5 text-mute">
                        This signs approve(0) for {row.symbol} on {chainNameForId(row.chainId)} after a simulation
                        check. {row.spenderLabel} will no longer be able to pull your {row.symbol}; a future swap
                        will ask for a fresh exact approval.
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-[12px] leading-6 text-mute">
              No active token allowances for the known spenders in scope.
            </p>
          )}

          {activePermit2.length ? (
            <>
              <h3 className="mt-5 text-[13px] font-semibold text-paper">Permit2 internal allowances</h3>
              <p className="mt-1 text-[11px] leading-5 text-mute">
                Inside Permit2, these are what actually let the spender pull your token (separate from the
                token allowance to Permit2 itself above).
              </p>
              <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-ink px-4">
                {activePermit2.map((row) => {
                  const key = "permit2:" + row.chainId + ":" + row.tokenAddress + ":" + row.spender;
                  return (
                    <li key={key} className="py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-[12.5px] text-paper">
                            {formatPermit2Amount(row.amount as bigint, row.decimals, row.symbol)} · {chainNameForId(row.chainId)} · {permit2ExpirationLabel(row.expiration)}
                          </span>
                          <span className="block break-all text-[11px] leading-5 text-mute">
                            Spender inside Permit2: {row.spenderLabel} · {row.spender}
                          </span>
                        </span>
                        {confirmKey === key ? (
                          <span className="flex shrink-0 flex-wrap gap-2">
                            <button type="button" disabled={busyKey !== null} onClick={() => void revokePermit2(row)} className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50">
                              {busyKey === key ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
                              Confirm revoke
                            </button>
                            <button type="button" disabled={busyKey !== null} onClick={() => setConfirmKey(null)} className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50">Keep</button>
                          </span>
                        ) : (
                          <button type="button" disabled={busyKey !== null} onClick={() => setConfirmKey(key)} className="btn-secondary inline-flex min-h-11 shrink-0 items-center text-[12px] disabled:opacity-50">Revoke</button>
                        )}
                      </div>
                      {confirmKey === key ? (
                        <p className="mt-2 text-[11px] leading-5 text-mute">
                          This signs Permit2 approve({row.symbol}, spender, 0, 0) on {chainNameForId(row.chainId)} after a
                          simulation check. {row.spenderLabel} will no longer be able to pull your {row.symbol} through Permit2.
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}

          {activeOperators.length ? (
            <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-ink px-4">
              {activeOperators.map((row) => {
                const key = "nft:" + row.collection + ":" + row.operator;
                return (
                  <li key={key} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-paper">
                          {row.collectionName} · operator approved
                        </span>
                        <span className="block break-all text-[11px] leading-5 text-mute">
                          Operator: {row.operatorLabel} · {row.operator}
                        </span>
                      </span>
                      {confirmKey === key ? (
                        <span className="flex shrink-0 flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void revokeOperator(row)}
                            className="btn inline-flex min-h-11 items-center gap-1.5 text-[12px] disabled:opacity-50"
                          >
                            {busyKey === key ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
                            Confirm revoke
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => setConfirmKey(null)}
                            className="btn-secondary inline-flex min-h-11 items-center text-[12px] disabled:opacity-50"
                          >
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => setConfirmKey(key)}
                          className="btn-secondary inline-flex min-h-11 shrink-0 items-center text-[12px] disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                    {confirmKey === key ? (
                      <p className="mt-2 text-[11px] leading-5 text-mute">
                        This signs setApprovalForAll(operator, false) on Base after a simulation check. Active
                        listings that rely on this approval will stop being fillable.
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 text-[12px] leading-6 text-mute">
              No marketplace operator approvals for registered collections.
            </p>
          )}
          <p className="mt-3 text-[11px] text-faint">
            Scanned {new Date(boundScan.at).toLocaleTimeString()} ·{" "}
            <a href={explorerAddressUrl(8453, account)} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              Base explorer <ExternalLink size={11} aria-hidden="true" className="inline" />
            </a>
          </p>
        </>
      )}

      {notice ? <p role="status" className="mt-3 text-[12px] leading-5 text-body">{notice}</p> : null}
      {failure ? <p role="alert" className="mt-3 text-[12px] leading-5 text-gold">{failure}</p> : null}
    </div>
  );
}
