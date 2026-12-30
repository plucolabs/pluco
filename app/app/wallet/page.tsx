"use client";

/**
 * Portfolio: the connected account's wallet across every supported chain.
 *
 * ONE EVM address works on Base, Ethereum, Arbitrum, Optimism, Polygon,
 * BNB Smart Chain and Avalanche — each chain card reads its own native
 * balance and curated verified tokens from that chain's RPC. ONE Bitcoin
 * wallet per embedded account shows its BTC address, QR, confirmed
 * balance (mempool.space) and explorer link. The legacy device wallet —
 * stored only in this browser — is kept below, clearly labelled.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits } from "ethers";
import { Check, Copy, ExternalLink, Loader2, QrCode, RefreshCw } from "lucide-react";
import Link from "next/link";
import { BitcoinSend } from "@/components/account/bitcoin-send";
import { WalletPanel } from "@/components/account/wallet-panel";
import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { useWallet } from "@/components/account/wallet-provider";
import { AddressQr } from "@/components/account/address-qr";
import { TokenIcon } from "@/components/ui/token-icon";
import { ChainIcon } from "@/components/ui/chain-icon";
import {
  BITCOIN_EXPLORER,
  EVM_CHAINS,
  chainKeyForId,
  chainNameForId,
  explorerAddressUrl,
} from "@/lib/chains";
import {
  formatBtc,
  readBitcoinBalance,
  readChainHoldings,
  type BitcoinAddressStats,
  type ChainHoldings,
} from "@/lib/wallet/multichain";
import { truncateDecimal } from "@/lib/wallet/trader-safety";
import { NATIVE_ETH, tokenBySlug, tokenPagePath } from "@/lib/tokens";
import { formatTokenPrice, priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { LiveIndicator, LivePrice } from "@/components/market/live-price";

type Loaded = { state: "loading" } | { state: "ready"; data: ChainHoldings } | { state: "failed"; error: string };

function tokenAmount(raw: bigint, decimals: number): string {
  return truncateDecimal(formatUnits(raw, decimals), 6);
}

export default function AppWallet() {
  const {
    account,
    activeName,
    chainId,
    bitcoinAddress,
    bitcoinPublicKey,
    bitcoinUnavailable,
    signBitcoinHash,
    isEmbeddedWallet,
    error: walletError,
  } = useWallet();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [holdings, setHoldings] = useState<Record<number, Loaded>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [bitcoin, setBitcoin] = useState<{ state: "idle" | "loading" | "ready" | "failed"; stats?: BitcoinAddressStats; error?: string }>({ state: "idle" });
  const [btcCopied, setBtcCopied] = useState(false);
  const [btcShowQr, setBtcShowQr] = useState(false);
  const priceFeed = useTokenPrices();
  const generation = useRef(0);
  const previousAccount = useRef<string | null>(account);

  // Account-switch generation guard: clear the previous account's
  // balances immediately and discard any read that lands after a switch.
  useEffect(() => {
    if (previousAccount.current !== account) {
      previousAccount.current = account;
      generation.current += 1;
      queueMicrotask(() => {
        setHoldings({});
        setBitcoin({ state: "idle" });
        setCopied(false);
        setBtcCopied(false);
        setShowQr(false);
        setBtcShowQr(false);
      });
    }
  }, [account]);

  const loadAll = useCallback(async () => {
    if (!account) {
      setHoldings({});
      return;
    }
    const current = generation.current;
    setRefreshing(true);
    setHoldings((prev) => {
      const next: Record<number, Loaded> = { ...prev };
      for (const chain of EVM_CHAINS) next[chain.chainId] = { state: "loading" };
      return next;
    });
    await Promise.all(EVM_CHAINS.map(async (chain) => {
      try {
        const data = await readChainHoldings(account, chain.chainId);
        if (generation.current !== current) return;
        setHoldings((prev) => ({ ...prev, [chain.chainId]: { state: "ready", data } }));
      } catch (cause) {
        if (generation.current !== current) return;
        setHoldings((prev) => ({
          ...prev,
          [chain.chainId]: { state: "failed", error: cause instanceof Error ? cause.message : "Could not read " + chain.name + " balances." },
        }));
      }
    }));
    if (generation.current === current) setRefreshing(false);
  }, [account]);

  useEffect(() => {
    queueMicrotask(() => void loadAll());
  }, [loadAll]);

  const loadBitcoin = useCallback(async () => {
    if (!bitcoinAddress) {
      setBitcoin({ state: "idle" });
      return;
    }
    const current = generation.current;
    setBitcoin({ state: "loading" });
    try {
      const stats = await readBitcoinBalance(bitcoinAddress);
      if (generation.current !== current) return;
      setBitcoin({ state: "ready", stats });
    } catch (cause) {
      if (generation.current !== current) return;
      setBitcoin({ state: "failed", error: cause instanceof Error ? cause.message : "Could not read the Bitcoin balance." });
    }
  }, [bitcoinAddress]);

  useEffect(() => {
    queueMicrotask(() => void loadBitcoin());
  }, [loadBitcoin]);

  async function copyText(value: string, onCopied: (ok: boolean) => void) {
    try {
      await navigator.clipboard.writeText(value);
      onCopied(true);
      window.setTimeout(() => onCopied(false), 2000);
    } catch {
      onCopied(false);
      setCopyFailed(true);
    }
  }

  const basePrice = priceFor(priceFeed, NATIVE_ETH);
  const currentChainName = chainId === null ? "network unknown" : chainNameForId(chainId);
  const currentChainKey = chainId === null ? null : chainKeyForId(chainId);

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
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[11px] text-body">
                {currentChainKey ? <ChainIcon chain={currentChainKey} size={14} /> : null}
                Connected · {currentChainName}
              </span>
            </div>
            <p className="mt-3 text-[12px] leading-6 text-mute">
              This one EVM address works on every chain below — same wallet, same address, no bridge needed to
              hold tokens on any of them. Your wallet is currently on {currentChainName}; trading switches
              networks for the chain you pay from.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={refreshing}
                className="btn-secondary disabled:opacity-60"
              >
                <RefreshCw size={13} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
                Refresh balances
              </button>
              <button type="button" onClick={() => void copyText(account, setCopied)} className="btn-secondary">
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
                href={explorerAddressUrl(chainId ?? 8453, account)}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={13} aria-hidden="true" /> {currentChainName} explorer
              </a>
            </div>
            {showQr ? (
              <div id="wallet-address-qr" className="mt-4 border-t border-line pt-4">
                <AddressQr value={account} label="Scan to send on any supported EVM chain" />
              </div>
            ) : null}
            {copyFailed ? (
              <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                Copy is unavailable in this browser. Select the address above to copy it manually.
              </p>
            ) : null}
            {walletError ? (
              <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{walletError}</p>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="text-[16px] font-semibold text-paper">Log in or sign up</h2>
            <p className="mt-1.5 text-[12.5px] leading-6 text-mute">
              Continue with email, Google or a passkey and a wallet is created for you —
              one EVM wallet that works on Base, Ethereum, Arbitrum, Optimism, Polygon,
              BNB Smart Chain and Avalanche, plus one Bitcoin wallet — synced across
              devices. Or connect a wallet app.
            </p>
            <WalletButtons className="mt-4" />
          </>
        )}
      </section>

      {account ? (
        <section aria-label="Balances across chains" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-paper">Balances across chains</h2>
            <LiveIndicator feed={priceFeed} />
          </div>
          <p className="mt-1.5 text-[12px] leading-6 text-mute">
            Each chain reads its own native balance and the verified tokens we track on it. A failed read
            shows as unknown (—), never as zero.
          </p>
          <div className="mt-4 grid gap-4">
            {EVM_CHAINS.map((chain) => {
              const loaded = holdings[chain.chainId];
              const key = chain.key;
              const ready = loaded?.state === "ready" ? loaded.data : null;
              const nativeRow = ready?.tokens.find((row) => row.token.address.toLowerCase() === "0x0000000000000000000000000000000000000000");
              const nativeFormatted = nativeRow?.raw != null ? formatUnits(nativeRow.raw, chain.nativeDecimals) : null;
              const nativeUsd = chain.chainId === 8453 && nativeFormatted !== null
                ? usdValue(Number(nativeFormatted), basePrice)
                : null;
              const tokenRows = (ready?.tokens ?? []).filter(
                (row) => row.token.address.toLowerCase() !== "0x0000000000000000000000000000000000000000" && row.raw !== null && row.raw > 0n,
              );
              return (
                <section key={chain.chainId} aria-label={chain.name + " balances"} className="rounded-2xl border border-line bg-surface p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-[14px] font-semibold text-paper">
                      <ChainIcon chain={key} size={20} /> {chain.name}
                    </p>
                    <a
                      href={explorerAddressUrl(chain.chainId, account)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper"
                    >
                      Explorer <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                  {loaded?.state === "loading" || !loaded ? (
                    <p role="status" className="mt-2 flex items-center gap-2 text-[12px] text-mute">
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Reading {chain.name} balances…
                    </p>
                  ) : loaded.state === "failed" ? (
                    <p role="alert" className="mt-2 text-[12px] leading-5 text-gold">{loaded.error}</p>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <TokenIcon symbol={chain.nativeSymbol} size={26} chain={key} logoUrl={chain.logo} />
                        <span className="num text-[20px] font-semibold text-paper">
                          {nativeRow?.raw != null ? tokenAmount(nativeRow.raw, chain.nativeDecimals) : "—"} {chain.nativeSymbol}
                        </span>
                        {chain.nativeSymbol === "ETH" ? (
                          <span className="text-[11px] text-mute">
                            1 ETH = <LivePrice price={basePrice} />
                          </span>
                        ) : null}
                        {nativeUsd !== null ? (
                          <span className="num text-[11px] text-mute">≈ {formatTokenPrice(nativeUsd)}</span>
                        ) : null}
                      </div>
                      {ready?.error ? <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">{ready.error}</p> : null}
                      {tokenRows.length ? (
                        <ul className="mt-3 divide-y divide-line">
                          {tokenRows.map(({ token, raw }) => {
                            const value = raw as bigint;
                            const baseToken = chain.chainId === 8453 ? tokenBySlug(token.symbol) : undefined;
                            const hasPage = Boolean(baseToken && baseToken.address.toLowerCase() === token.address.toLowerCase());
                            const usd = chain.chainId === 8453
                              ? usdValue(Number(formatUnits(value, token.decimals)), priceFor(priceFeed, token.address))
                              : null;
                            return (
                              <li key={token.address} className="flex items-center justify-between gap-3 py-2.5">
                                <span className="flex min-w-0 items-center gap-2.5 text-[13px] text-paper">
                                  <TokenIcon symbol={token.symbol} address={token.address} size={34} chain={key} logoUrl={token.logo} />
                                  {hasPage && baseToken ? (
                                    <Link href={tokenPagePath(baseToken)} className="shrink-0 underline underline-offset-4" aria-label={token.symbol + " price and data"}>{token.symbol}</Link>
                                  ) : <span className="shrink-0">{token.symbol}</span>}
                                  <span title={token.name} className="min-w-0 break-words text-[11px] text-mute">{token.name}</span>
                                </span>
                                <span className="shrink-0 text-right">
                                  <span className="num block text-[13px] text-body" title={formatUnits(value, token.decimals) + " " + token.symbol + " (exact)"}>
                                    {tokenAmount(value, token.decimals)} {token.symbol}
                                  </span>
                                  {usd !== null ? <span className="num block text-[11px] text-mute">≈ {formatTokenPrice(usd)}</span> : null}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="mt-3 text-[12px] text-mute">
                          No tracked {chain.short} tokens held. <Link href="/trade/" className="text-paper underline underline-offset-4">Trade on {chain.short}</Link>
                        </p>
                      )}
                    </>
                  )}
                </section>
              );
            })}
          </div>
        </section>
      ) : null}

      {account && isEmbeddedWallet ? (
        <section aria-label="Bitcoin wallet" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-[15px] font-semibold text-paper"><ChainIcon chain="bitcoin" size={20} /> Bitcoin wallet</p>
            {bitcoinAddress ? (
              <a href={BITCOIN_EXPLORER + "/address/" + bitcoinAddress} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-[11px] text-mute underline underline-offset-4 hover:text-paper">
                Explorer <ExternalLink size={12} aria-hidden="true" />
              </a>
            ) : null}
          </div>
          {bitcoinAddress ? (
            <>
              <p className="mt-2 text-[12px] leading-6 text-mute">
                Your account&apos;s own Bitcoin wallet, created with your account and restored on every login.
                Receive BTC here, send BTC below, and buy or sell BTC for EVM tokens on the trade page.
              </p>
              <p className="num mt-3 break-all text-[12px] text-paper">{bitcoinAddress}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyText(bitcoinAddress, setBtcCopied)} className="btn-secondary">
                  {btcCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {btcCopied ? "Copied" : "Copy BTC address"}
                </button>
                <button type="button" onClick={() => setBtcShowQr((value) => !value)} aria-expanded={btcShowQr} className="btn-secondary">
                  <QrCode size={13} aria-hidden="true" /> {btcShowQr ? "Hide QR" : "Show QR"}
                </button>
                <button type="button" onClick={() => void loadBitcoin()} disabled={bitcoin.state === "loading"} className="btn-secondary disabled:opacity-60">
                  <RefreshCw size={13} aria-hidden="true" className={bitcoin.state === "loading" ? "animate-spin" : undefined} /> Refresh BTC balance
                </button>
              </div>
              {btcShowQr ? (
                <div className="mt-4 border-t border-line pt-4">
                  <AddressQr value={bitcoinAddress} label="Scan to send Bitcoin" />
                </div>
              ) : null}
              <p className="num mt-4 text-[22px] font-semibold text-paper">
                {bitcoin.state === "ready" && bitcoin.stats
                  ? formatBtc(bitcoin.stats.balanceSats) + " BTC"
                  : bitcoin.state === "loading" ? "… BTC" : "— BTC"}
              </p>
              <p className="mt-1 text-[11px] leading-5 text-mute">
                {bitcoin.state === "ready" && bitcoin.stats
                  ? "Confirmed balance · " + bitcoin.stats.txCount + " transaction" + (bitcoin.stats.txCount === 1 ? "" : "s") + " · read from mempool.space"
                  : bitcoin.state === "failed"
                    ? (bitcoin.error || "Could not read the Bitcoin balance right now.")
                    : "Reading confirmed balance from mempool.space…"}
              </p>
              <BitcoinSend
                address={bitcoinAddress}
                publicKey={bitcoinPublicKey}
                signHash={signBitcoinHash}
                unavailable={bitcoinUnavailable}
                onSent={() => loadBitcoin()}
              />
              <p className="mt-3 text-[11px] leading-5 text-faint">
                The recovery phrase and private key can be exported on the Connect page.
              </p>
            </>
          ) : bitcoinUnavailable ? (
            <p role="status" className="mt-2 text-[12px] leading-6 text-body">
              Bitcoin actions are unavailable right now: the sign-in project does not have Bitcoin
              extended-chain wallets enabled for this account, so its Bitcoin wallet could not be loaded or
              created. Your EVM wallet is unaffected. Reloading the page retries.
            </p>
          ) : (
            <p className="mt-2 text-[12px] leading-6 text-mute">
              Your Bitcoin wallet is created automatically with your account. If it does not appear after a
              moment, reload the page — your EVM wallet is unaffected.
            </p>
          )}
        </section>
      ) : account && !isEmbeddedWallet ? (
        <section aria-label="Bitcoin wallet" className="mt-8 rounded-2xl border border-line bg-surface p-5">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-paper"><ChainIcon chain="bitcoin" size={20} /> Bitcoin wallet</p>
          <p className="mt-2 text-[12px] leading-6 text-mute">
            A Bitcoin wallet comes with the email, Google or passkey account wallet. An external wallet app
            keeps custody on its own chain; you can still buy BTC to a Bitcoin address from the trade page.
          </p>
        </section>
      ) : null}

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
