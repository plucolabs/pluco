"use client";

/**
 * Portfolio: the connected account (email/Google/passkey wallet or wallet
 * app) with its real Base ETH balance first; the legacy device wallet —
 * stored only in this browser — is kept below, clearly labelled as such.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Interface, formatUnits } from "ethers";
import { AlertTriangle, Check, Copy, ExternalLink, Loader2, QrCode, RefreshCw } from "lucide-react";
import { WalletPanel } from "@/components/account/wallet-panel";
import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { useWallet } from "@/components/account/wallet-provider";
import { formatEth } from "@/lib/chain-config";
import { getBaseProvider, withTimeout } from "@/lib/rpc";
import { multicall } from "@/lib/onchain";
import { CURATED_TOKENS, NATIVE_ETH, tokenPagePath } from "@/lib/tokens";
import { TokenIcon } from "@/components/ui/token-icon";
import { formatTokenPrice, priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { LiveIndicator, LivePrice } from "@/components/market/live-price";
import { AddressQr } from "@/components/account/address-qr";
import Link from "next/link";
import { filterSortPortfolio, parseBalance, parsePortfolioPrefs, PORTFOLIO_PREFS_KEY, type PortfolioSort } from "@/lib/portfolio-core";
import { truncateDecimal } from "@/lib/wallet/trader-safety";

export default function AppWallet() {
  const { account, activeName, onBase, chainId, error: walletError, switchToBase } = useWallet();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [tokenBalances, setTokenBalances] = useState<Record<string, string>>({});
  const priceFeed = useTokenPrices();
  const [heldOnly, setHeldOnly] = useState(true);
  const [sort, setSort] = useState<PortfolioSort>("value");
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const prefs = parsePortfolioPrefs(window.localStorage.getItem(PORTFOLIO_PREFS_KEY));
        setHeldOnly(prefs.heldOnly);
        setSort(prefs.sort);
      } catch { /* defaults stand */ }
    });
  }, []);
  const savePrefs = (next: { heldOnly: boolean; sort: PortfolioSort }) => {
    setHeldOnly(next.heldOnly);
    setSort(next.sort);
    try { window.localStorage.setItem(PORTFOLIO_PREFS_KEY, JSON.stringify(next)); } catch { /* session only */ }
  };
  // One Multicall3 eth_call for every curated balanceOf (decimals and
  // symbol are known locally from the verified curated list), through
  // the fallback provider with a timeout — not ~50 tokens x 4 reads
  // against a single RPC endpoint.
  const loadTokenBalances = useCallback(async (owner: string) => {
    const tokens = CURATED_TOKENS.filter((t) => t.address !== NATIVE_ETH);
    const iface = new Interface(["function balanceOf(address) view returns (uint256)"]);
    try {
      const rows = await withTimeout(
        multicall(tokens.map((token) => ({ target: token.address, iface, fragment: "balanceOf", args: [owner] }))),
        20_000,
        "Token balance read timed out."
      );
      return Object.fromEntries(tokens.map((token, i) => {
        const raw = rows[i]?.[0];
        return [token.address.toLowerCase(), raw === undefined || raw === null ? "—" : formatUnits(BigInt(raw as bigint), token.decimals)];
      }));
    } catch {
      return Object.fromEntries(tokens.map((token) => [token.address.toLowerCase(), "—"]));
    }
  }, []);

  // Account-switch generation guard: clear the previous account's
  // balances immediately and discard any read that lands after a switch.
  const accountGeneration = useRef(0);
  const previousAccount = useRef<string | null>(account);
  useEffect(() => {
    if (previousAccount.current !== account) {
      previousAccount.current = account;
      accountGeneration.current += 1;
      queueMicrotask(() => {
        setTokenBalances({});
        setBalance(null);
        setBalanceError(null);
        setCopied(false);
        setShowQr(false);
      });
    }
  }, [account]);
  useEffect(() => {
    if (!account) { queueMicrotask(() => setTokenBalances({})); return; }
    const generation = accountGeneration.current;
    let live = true;
    void loadTokenBalances(account).then((rows) => {
      if (live && generation === accountGeneration.current) setTokenBalances(rows);
    });
    return () => { live = false; };
  }, [account, loadTokenBalances]);

  const refreshing = useRef(false);
  const refreshBalance = useCallback(async () => {
    if (!account) {
      setBalance(null);
      setBalanceError(null);
      return;
    }
    if (refreshing.current) return;
    refreshing.current = true;
    const generation = accountGeneration.current;
    const current = () => generation === accountGeneration.current;
    setLoadingBalance(true);
    setBalanceError(null);
    try {
      // Fallback-provider read with a timeout; formatEth keeps full
      // precision, trimming only trailing zeros.
      const wei = await withTimeout(getBaseProvider().getBalance(account), 15_000, "Balance read timed out.");
      if (current()) setBalance(formatEth(wei));
    } catch {
      if (current()) {
        setBalance(null);
        setBalanceError("Could not read your Base balance. Check your connection and retry.");
      }
    } finally {
      refreshing.current = false;
      if (current()) setLoadingBalance(false);
    }
    if (account) {
      void loadTokenBalances(account).then((rows) => {
        if (current()) setTokenBalances(rows);
      });
    }
  }, [account, loadTokenBalances]);

  useEffect(() => {
    queueMicrotask(() => {
      setBalance(null);
      void refreshBalance();
    });
  }, [refreshBalance]);

  async function copyAddress() {
    if (!account) return;
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(account);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyFailed(true);
    }
  }

  return (
    <main className="max-w-[620px]">
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Portfolio</p>
      <h1 className="mt-2 text-[24px] font-semibold text-paper">Your wallet</h1>

      <section aria-label="Connected account" className="card mt-6 rounded-2xl p-5 sm:p-6">
        {account ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-faint">{activeName || "Connected account"}</p>
                <p className="num mt-1.5 break-all text-[13.5px] text-paper">{account}</p>
              </div>
              <span className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[11px] text-body">
                {onBase ? "Connected · Base" : chainId === null ? "Connected · Network unknown" : "Connected · Wrong network"}
              </span>
            </div>

            <div className="mt-5 border-t border-line pt-4">
              <p className="text-[11px] text-faint">Base balance</p>
              {loadingBalance && balance === null ? (
                <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-mute">
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading balance…
                </p>
              ) : balance !== null ? (
                <>
                  <p className="num mt-1.5 break-all text-[25px] leading-tight text-paper" title={balance + " ETH (exact)"}>{truncateDecimal(balance, 6)} ETH</p>
                  <p className="num mt-1 text-[12px] text-mute">
                    {(() => { const v = usdValue(Number(balance), priceFor(priceFeed, NATIVE_ETH)); return v === null ? "" : "≈ " + formatTokenPrice(v) + " · "; })()}
                    1 ETH = <LivePrice price={priceFor(priceFeed, NATIVE_ETH)} />
                  </p>
                </>
              ) : (
                <p className="num mt-1.5 text-[25px] leading-tight text-paper">— ETH</p>
              )}
              {balanceError ? (
                <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{balanceError}</p>
              ) : null}
              {!onBase ? (
                <p className="mt-2 text-[12px] leading-5 text-mute">
                  This is your address&apos;s balance on Base. Your wallet is{" "}
                  {chainId === null ? "on an unknown network" : "currently on another network"} — switch before transacting.
                </p>
              ) : null}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void refreshBalance()}
                disabled={loadingBalance}
                className="btn-secondary disabled:opacity-60"
              >
                <RefreshCw size={13} aria-hidden="true" className={loadingBalance ? "animate-spin" : undefined} />
                Refresh balance
              </button>
              <button type="button" onClick={() => void copyAddress()} className="btn-secondary">
                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                {copied ? "Copied" : "Copy address"}
              </button>
              <button
                type="button"
                onClick={() => setShowQr((value) => !value)}
                aria-expanded={showQr}
                aria-controls="wallet-address-qr"
                className="btn-secondary"
              >
                <QrCode size={13} aria-hidden="true" /> {showQr ? "Hide QR" : "Show QR"}
              </button>
              <a
                className="btn-secondary"
                href={"https://basescan.org/address/" + account}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={13} aria-hidden="true" /> BaseScan
              </a>
              {!onBase ? (
                <button
                  type="button"
                  onClick={() => {
                    setSwitchError(null);
                    void switchToBase().catch((cause: unknown) =>
                      setSwitchError(cause instanceof Error ? cause.message : "Could not switch to Base."));
                  }}
                  className="btn-secondary text-gold"
                >
                  <AlertTriangle size={13} aria-hidden="true" /> Switch to Base
                </button>
              ) : null}
            </div>
            {showQr ? (
              <div id="wallet-address-qr" className="mt-4 border-t border-line pt-4">
                <AddressQr value={account} label="Scan to send on Base" />
              </div>
            ) : null}
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-faint">Tokens on Base</p>
                <Link href="/trade" className="inline-flex min-h-11 items-center text-[11px] text-mute underline underline-offset-4 hover:text-paper">Trade tokens</Link>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <LiveIndicator feed={priceFeed} />
                <p className="num text-[12px] text-body">
                  {(() => {
                    let total = usdValue(Number(balance), priceFor(priceFeed, NATIVE_ETH)) ?? 0;
                    let complete = balance !== null && priceFor(priceFeed, NATIVE_ETH) !== undefined;
                    for (const token of CURATED_TOKENS) {
                      if (token.address === NATIVE_ETH) continue;
                      const raw = tokenBalances[token.address.toLowerCase()];
                      const value = raw && raw !== "—" ? usdValue(Number(raw.replace(/,/g, "")), priceFor(priceFeed, token.address)) : null;
                      if (raw === undefined || raw === "—") complete = false;
                      else if (value === null && Number(raw.replace(/,/g, "")) > 0) complete = false;
                      else if (value !== null) total += value;
                    }
                    return balance === null && Object.keys(tokenBalances).length === 0 ? "Total (ETH + curated tokens) ≈ —" : "Total (ETH + curated tokens) ≈ " + formatTokenPrice(total) + (complete ? "" : " (partial)");
                  })()}
                </p>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={heldOnly}
                  onClick={() => savePrefs({ heldOnly: !heldOnly, sort })}
                  className={"focus-ring inline-flex min-h-11 items-center rounded-full border px-4 text-[12.5px] font-medium transition " + (heldOnly ? "border-paper bg-paper text-ink" : "border-line bg-surface text-body hover:border-line-strong hover:text-paper")}
                >
                  {heldOnly ? "Held only" : "Show all tokens"}
                </button>
                <label className="flex items-center gap-2 text-[12.5px] text-mute">
                  Sort
                  <select
                    value={sort}
                    onChange={(event) => savePrefs({ heldOnly, sort: event.target.value as PortfolioSort })}
                    aria-label="Sort tokens"
                    className="h-11 rounded-full border border-line bg-surface px-4 text-[13px] text-paper outline-none focus:border-line-strong"
                  >
                    <option value="value">USD value</option>
                    <option value="balance">Balance</option>
                    <option value="name">Name</option>
                  </select>
                </label>
              </div>
              {(() => {
                const rows = CURATED_TOKENS.filter((t) => t.address !== NATIVE_ETH).map((token) => {
                  const raw = tokenBalances[token.address.toLowerCase()];
                  const balance = parseBalance(raw);
                  return { token, symbol: token.symbol, name: token.name, balance, usd: balance === null ? null : usdValue(balance, priceFor(priceFeed, token.address)) };
                });
                const visible = filterSortPortfolio(rows, { heldOnly, sort });
                if (Object.keys(tokenBalances).length === 0) return <p role="status" className="mt-3 flex items-center gap-2 text-[12.5px] text-mute"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading token balances from Base…</p>;
                if (!visible.length) {
                  return (
                    <p className="mt-3 rounded-2xl border border-dashed border-line-strong px-5 py-8 text-center text-[13px] leading-6 text-mute">
                      No token balances yet on Base.{" "}
                      <Link href="/trade/" className="text-paper underline underline-offset-4">Trade tokens</Link>{" "}
                      or tap “Show all tokens” to browse the full list.
                    </p>
                  );
                }
                return (
              <ul className="mt-3 divide-y divide-line">
                {visible.map(({ token }) => (
                  <li key={token.address} className="flex items-center justify-between gap-3 py-2.5">
                    <Link href={tokenPagePath(token)} className="flex min-h-[44px] min-w-0 items-center gap-2.5 text-[13px] text-paper" aria-label={token.symbol + " price and data"}>
                      <TokenIcon symbol={token.symbol} address={token.address} size={36} chain="base" />
                      <span className="shrink-0">{token.symbol}</span> <span title={token.name} className="min-w-0 break-words text-[11px] text-mute">{token.name}</span>
                    </Link>
                    <span className="shrink-0 text-right">
                      <span className="num block text-[13px] text-body" title={tokenBalances[token.address.toLowerCase()] && tokenBalances[token.address.toLowerCase()] !== "—" ? tokenBalances[token.address.toLowerCase()] + " " + token.symbol + " (exact)" : undefined}>{(() => { const raw = tokenBalances[token.address.toLowerCase()]; const parsed = parseBalance(raw); return raw === "—" ? "—" : parsed === null || raw === undefined ? "…" : truncateDecimal(raw, 6); })()} {token.symbol}</span>
                      <span className="num block text-[11px] text-mute">
                        {(() => { const raw = tokenBalances[token.address.toLowerCase()]; const v = raw && raw !== "—" ? usdValue(Number(raw.replace(/,/g, "")), priceFor(priceFeed, token.address)) : null; return v === null ? (raw && raw !== "—" && Number(raw) > 0 ? "value unknown · " : "") : "≈ " + formatTokenPrice(v) + " · "; })()}
                        <LivePrice price={priceFor(priceFeed, token.address)} />
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
                );
              })()}
            </div>
            {copyFailed ? (
              <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                Copy is unavailable in this browser. Select the address above to copy it manually.
              </p>
            ) : null}
            {switchError || walletError ? (
              <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">
                {switchError || walletError}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="text-[16px] font-semibold text-paper">Log in or sign up</h2>
            <p className="mt-1.5 text-[12.5px] leading-6 text-mute">
              Continue with email, Google or a passkey and a wallet is created for you,
              synced across devices — or connect a wallet app. Your Base balance and
              collection show here once connected.
            </p>
            <WalletButtons className="mt-4" />
          </>
        )}
      </section>

      <section aria-label="Legacy device wallet" className="mt-10">
        <h2 className="text-[16px] font-semibold text-paper">Legacy device wallet</h2>
        <p className="mt-1.5 max-w-[560px] text-[12.5px] leading-6 text-mute">
          Older PLUCO wallets stored only in this browser, protected by a passphrase.
          This is separate from the connected account above and does not sync across
          devices — keep its recovery phrase backed up.
        </p>
        <div className="mt-6 grid gap-8">
          <WalletPanel />
          <EmbeddedWalletSetup />
        </div>
      </section>
    </main>
  );
}
