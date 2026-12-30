"use client";

/**
 * Token data page body: big official icon, live price, real OHLCV
 * chart (GeckoTerminal pool candles), pool stats, trade counts,
 * connected balance, and the swap widget preset to this token.
 * Every number is source-reported or "—"; nothing is invented.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { formatUnits } from "ethers";
import {
  ArrowLeft, BadgeCheck, ChartColumn, Check, Copy, ExternalLink, Loader2,
  ShieldCheck, TriangleAlert, Wallet,
} from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";
import { BaseTokenMarket } from "@/components/market/base-token-market";
import { Change24h, LiveIndicator, LivePrice } from "@/components/market/live-price";
import { useWallet } from "@/components/account/wallet-provider";
import { NATIVE_ETH, type CuratedToken } from "@/lib/tokens";
import { formatTokenPrice, priceFor, useTokenPrices, usdValue } from "@/lib/token-prices";
import { chartSideFor, ohlcvCacheKey, ohlcvUrl, parseOhlcvForToken, readOhlcvCache, writeOhlcvCache } from "@/lib/token-chart";
import { baseProvider, readEthBalance, readToken } from "@/lib/wallet/assets";
import { truncateDecimal } from "@/lib/wallet/trader-safety";
import { formatUsdValue } from "@/lib/market/format";

const WETH = "0x4200000000000000000000000000000000000006";
const TIMEFRAMES = [
  { id: "24H", path: "hour", aggregate: 1, limit: 24 },
  { id: "7D", path: "hour", aggregate: 4, limit: 42 },
  { id: "30D", path: "day", aggregate: 1, limit: 30 },
  { id: "90D", path: "day", aggregate: 1, limit: 90 },
] as const;

function compact(value?: number) {
  return value && value > 0 ? formatUsdValue(value, { compact: true }) ?? "—" : "—";
}

export { parseOhlcv } from "@/lib/token-chart";

export function TokenDetail({ token }: { token: CuratedToken }) {
  const feed = useTokenPrices();
  const { account } = useWallet();
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number]>(TIMEFRAMES[0]);
  const [chart, setChart] = useState<{ key: string; points: { t: number; close: number }[]; error: string | null } | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceState, setBalanceState] = useState<"idle" | "loading" | "error">("idle");
  const [balanceNonce, setBalanceNonce] = useState(0);
  const [copied, setCopied] = useState(false);

  const live = priceFor(feed, token.address);
  // Native ETH charts from the WETH pool (1:1 redeemable).
  const chartPrice = live?.pairAddress
    ? live
    : token.address === NATIVE_ETH ? priceFor(feed, WETH) : undefined;
  const pairAddress = chartPrice?.pairAddress;
  // Candles are denominated in the pool's base token by default;
  // a quote-side token (USDC in WETH/USDC) must request quote
  // candles or the chart plots the counter-token's range.
  const chartTokenAddress = token.address === NATIVE_ETH ? WETH : token.address;
  const chartSide = chartSideFor(chartTokenAddress, chartPrice) ?? "base";
  const chartKey = pairAddress ? pairAddress + ":" + chartSide + ":" + timeframe.id : null;

  // No page-level 1s clock: LiveIndicator owns its own leaf tick.
  useEffect(() => {
    if (!pairAddress || !chartKey) return;
    const cacheKey = ohlcvCacheKey(pairAddress, chartSide, timeframe.id);
    const cached = readOhlcvCache(cacheKey);
    if (cached) {
      queueMicrotask(() => setChart({
        key: chartKey, points: cached,
        error: cached.length > 1 ? null : "No chart data returned for this pool yet.",
      }));
      return;
    }
    let liveFlag = true;
    const url = ohlcvUrl(pairAddress, timeframe, chartSide);
    fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12_000) })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(res.status === 429 ? "Chart unavailable: rate limit reached." : "Chart data could not be loaded.");
        // Never plot another token's candles: the response must be
        // denominated in this token (meta.base address match).
        const parsed = parseOhlcvForToken(data, chartTokenAddress);
        if (parsed.mismatch) throw new Error("Chart pool returned candles for a different token; not showing them.");
        return parsed.points;
      })
      .then((points) => {
        writeOhlcvCache(cacheKey, points);
        if (liveFlag) setChart({ key: chartKey, points, error: points.length > 1 ? null : "No chart data returned for this pool yet." });
      })
      .catch((cause: unknown) => {
        if (liveFlag) setChart({ key: chartKey, points: [], error: cause instanceof Error ? cause.message : "Chart data could not be loaded." });
      });
    return () => { liveFlag = false; };
  }, [pairAddress, chartKey, timeframe, chartSide, chartTokenAddress]);

  useEffect(() => {
    let cancelled = false;
    if (!account) { queueMicrotask(() => { if (!cancelled) { setBalance(null); setBalanceState("idle"); } }); return; }
    queueMicrotask(() => { if (!cancelled) setBalanceState("loading"); });
    (async () => {
      try {
        const raw = token.address === NATIVE_ETH
          ? await readEthBalance(account, baseProvider())
          : (await readToken(token.address, account, baseProvider())).raw;
        if (!cancelled) { setBalance(formatUnits(raw, token.decimals)); setBalanceState("idle"); }
      } catch {
        if (!cancelled) { setBalance(null); setBalanceState("error"); }
      }
    })();
    return () => { cancelled = true; };
  }, [account, token, balanceNonce]);

  const points = useMemo(() => (chart && chart.key === chartKey ? chart.points : []), [chart, chartKey]);
  const chartError = chart && chart.key === chartKey ? chart.error : null;
  const chartLoading = Boolean(pairAddress) && (!chart || chart.key !== chartKey);
  const path = useMemo(() => {
    if (points.length < 2) return "";
    const width = 640, height = 180;
    const min = Math.min(...points.map((p) => p.close));
    const max = Math.max(...points.map((p) => p.close));
    const span = max - min || 1;
    return points.map((p, i) => {
      const x = (i / (points.length - 1)) * width;
      const y = height - ((p.close - min) / span) * (height - 16) - 8;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
  }, [points]);
  const up = points.length > 1 && points[points.length - 1].close >= points[0].close;
  const balanceUsd = balance !== null ? usdValue(Number(balance), live) : null;

  // Every figure is labelled with the source that reported it; pool
  // figures come from DexScreener's selected Base pool (deepest of the
  // full pair list only for priority tokens), and a CoinGecko
  // fallback price carries no pool figures at all.
  const priceSource = live ? (live.source === "coingecko" ? "CoinGecko" : "DexScreener") : "source pending";
  const stats: [string, string][] = [
    ["Price source", priceSource],
    ["Liquidity (DexScreener selected pool)", compact(live?.liquidityUsd)],
    ["24h volume (DexScreener pool)", compact(live?.volume24h)],
    ["Market cap (DexScreener)", compact(live?.marketCap)],
    ["Fully diluted value (DexScreener)", compact(live?.fdv)],
    ["24h trades (DexScreener pool)", live?.txns24h ? `${live.txns24h.buys + live.txns24h.sells} (${live.txns24h.buys} buys · ${live.txns24h.sells} sells)` : "—"],
    ["Selected pool venue (DexScreener)", live?.dexId ? live.dexId : "—"],
    ["Decimals (onchain / LI.FI list)", String(token.decimals)],
    ["Kind (PLUCO curation)", token.kind],
  ];

  return (
    <div>
      <Link href="/trade/" className="inline-flex min-h-[44px] items-center gap-1.5 text-[12px] text-mute hover:text-paper">
        <ArrowLeft size={14} aria-hidden="true" />All tokens
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <TokenIcon symbol={token.symbol} address={token.address} size={72} chain="base" />
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-[26px] leading-tight">
            {token.name}
            <span className="text-mute">{token.symbol}</span>
            <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[10px] text-mute">
              <BadgeCheck size={14} aria-hidden="true" />Curated · address checked
            </span>
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-mute">
            {token.address === NATIVE_ETH ? (
              <span>Native Base asset · ETH</span>
            ) : (
              <>
                <span className="break-all font-mono text-[11px]">{token.address}</span>
                <button type="button" aria-label={"Copy " + token.symbol + " contract address"}
                  onClick={() => { if (!navigator.clipboard) return; void navigator.clipboard.writeText(token.address).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }).catch(() => setCopied(false)); }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-line px-2.5 text-[11px] hover:border-line-strong">
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? "Copied" : "Copy"}
                </button>
                <a href={"https://basescan.org/token/" + token.address} target="_blank" rel="noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-line px-2.5 text-[11px] hover:border-line-strong">
                  BaseScan<ExternalLink size={14} aria-hidden="true" />
                </a>
              </>
            )}
          </p>
        </div>
        <div className="w-full text-left sm:ml-auto sm:w-auto sm:text-right">
          <p className="text-[26px] leading-tight"><LivePrice price={live} /></p>
          <p className="mt-1 flex items-center gap-2 text-[12px] text-mute sm:justify-end">
            <span>24h</span><Change24h price={live} />
          </p>
          <LiveIndicator feed={feed} />
          {feed.pairListsStale ? <p className="mt-1 text-[10px] text-faint">Pool list is stale{feed.pairListsAt ? " (fetched " + new Date(feed.pairListsAt).toLocaleTimeString("en-US") + ")" : ""}; pool stats may lag.</p> : null}
        </div>
      </div>

      <section className="mt-6 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-label={token.symbol + " price chart"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <ChartColumn size={16} aria-hidden="true" className="text-mute" />Price chart
          </h2>
          <div className="flex gap-1" role="group" aria-label="Chart timeframe">
            {TIMEFRAMES.map((tf) => (
              <button key={tf.id} type="button" onClick={() => setTimeframe(tf)} aria-pressed={timeframe.id === tf.id}
                className={`min-h-[44px] rounded-full px-3 text-[12px] ${timeframe.id === tf.id ? "bg-paper text-ink" : "border border-line text-mute hover:text-paper"}`}>
                {tf.id}
              </button>
            ))}
          </div>
        </div>
        {path ? (
          <>
            <svg viewBox="0 0 640 180" preserveAspectRatio="none" role="img"
              aria-label={`${token.symbol} price chart, ${timeframe.id}`} className="mt-4 h-[180px] w-full">
              <path d={path} fill="none" strokeWidth="2" className={up ? "stroke-emerald-400" : "stroke-red-400"} />
            </svg>
            <p className="num mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-faint">
              <span>{new Date(points[0].t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })}</span>
              <span className="hidden sm:inline">{formatTokenPrice(points[0].close)} → {formatTokenPrice(points[points.length - 1].close)}</span>
              <span>{new Date(points[points.length - 1].t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })}</span>
            </p>
          </>
        ) : chartLoading || (!pairAddress && feed.loading) ? (
          <p role="status" className="mt-6 flex items-center gap-2 text-[12px] text-faint">
            <Loader2 size={14} aria-hidden="true" className="animate-spin" />Loading chart…
          </p>
        ) : (
          <p role="alert" className="mt-6 flex items-center gap-2 text-[12px] text-gold">
            <TriangleAlert size={14} aria-hidden="true" />
            {chartError ?? "No chart pool found for this token yet; its live price above is real."}
          </p>
        )}
        <p className="mt-3 text-[10px] leading-5 text-faint">
          Pool candles from GeckoTerminal for the selected Base pool. Reference prices; swap quotes may differ.
          {live?.pairUrl ? <> <a href={live.pairUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">View pool on DexScreener</a></> : null}
        </p>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-label={token.symbol + " market data"}>
          <h2 className="text-[15px] font-semibold">Market data</h2>
          <dl className="mt-4 space-y-2.5 text-[12.5px]">
            {stats.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4">
                <dt className="min-w-0 text-mute">{label}</dt>
                <dd className="num shrink-0 text-right text-paper">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 flex items-start gap-2 text-[11px] leading-5 text-mute">
            <ShieldCheck size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Curated by PLUCO: address and decimals checked against LI.FI&apos;s Base token list and an
              onchain symbol/decimals read. Curation is not a safety guarantee and not an endorsement —
              verify the full contract address before trading. Prices above are third-party reference
              data (DexScreener/CoinGecko; chart candles GeckoTerminal), not executable quotes.
            </span>
          </p>
          {account ? (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] text-paper">
              <Wallet size={14} aria-hidden="true" className="text-mute" />
              Your balance (read onchain): {balanceState === "loading" ? "loading…" : balanceState === "error" ? <>couldn&apos;t read <button type="button" onClick={() => setBalanceNonce((v) => v + 1)} className="inline-flex min-h-11 items-center underline underline-offset-4">Retry</button></> : balance === null ? "—" : `${truncateDecimal(balance, 6)} ${token.symbol}`}
              {balanceUsd !== null ? <span className="text-mute">≈ {formatTokenPrice(balanceUsd)}</span> : null}
            </p>
          ) : null}
        </section>
        <section aria-label={"Trade " + token.symbol}>
          <BaseTokenMarket presetToSymbol={token.symbol} hideAssets />
        </section>
      </div>
    </div>
  );
}
