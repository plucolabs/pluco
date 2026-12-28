"use client";

/**
 * A short list of major Base-ecosystem tokens with global market data from
 * CoinGecko: price, 24h change, market cap and volume are worldwide figures,
 * not Base-only volume, and this is not every tradeable token. Tapping a
 * token opens its chart and, where known, its Base contract.
 */

import { useEffect, useState } from "react";
import { ChartColumn, ChevronDown, Coins, Landmark, Loader2, RefreshCw, ScrollText, TrendingDown, TrendingUp, TriangleAlert } from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";

type Token = { symbol: string; name: string; id: string; address?: string };

type Market = {
  current_price?: number;
  price_change_percentage_24h?: number;
  market_cap?: number;
  total_volume?: number;
};

const TOKENS: Token[] = [
  { symbol: "ETH", name: "Ethereum", id: "ethereum" },
  { symbol: "WETH", name: "Wrapped Ether", id: "weth", address: "0x4200000000000000000000000000000000000006" },
  { symbol: "USDC", name: "USD Coin", id: "usd-coin", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
  { symbol: "USDT", name: "Tether", id: "tether", address: "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2" },
  { symbol: "DAI", name: "Dai", id: "dai", address: "0x50c5725949a6f0c72e6c4a641f24049a917db0cb" },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", id: "coinbase-wrapped-btc", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf" },
  { symbol: "EURC", name: "EURC", id: "euro-coin", address: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42" },
  { symbol: "USDS", name: "USDS Stablecoin", id: "usds", address: "0x820C137fa70C8691f0e44Dc420a5e53c168921Dc" },
  { symbol: "GHO", name: "Gho Token", id: "gho", address: "0x6Bb7a212910682DCFdbd5BCBb3e28FB4E8da10Ee" },
  { symbol: "cbETH", name: "Coinbase Wrapped Staked ETH", id: "coinbase-wrapped-staked-eth", address: "0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22" },
  { symbol: "AERO", name: "Aerodrome Finance", id: "aerodrome-finance", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631" },
];

function usd(value: number) {
  return "$" + value.toLocaleString(undefined, { maximumFractionDigits: value < 1 ? 4 : 2 });
}

function compact(value: number) {
  return "$" + value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 });
}

export function TokenMarketList() {
  const [markets, setMarkets] = useState<Record<string, Market>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [seriesState, setSeriesState] = useState<{ symbol: string | null; points: number[]; error: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const series = seriesState?.symbol === selected ? seriesState.points : [];
  const seriesError = seriesState?.symbol === selected ? seriesState.error : null;
  const seriesLoading = selected !== null && seriesState?.symbol !== selected;

  useEffect(() => {
    let live = true;
    const ids = TOKENS.map((t) => t.id).join(",");
    fetch(
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=" +
        ids +
        "&price_change_percentage=24h"
    )
      .then(async (res) => {
        const data: unknown = await res.json().catch(() => null);
        // Rate-limit and other error payloads are JSON too — never treat
        // them as market rows.
        if (!res.ok || !Array.isArray(data)) {
          throw new Error(res.status === 429
            ? "CoinGecko rate limit reached. Global market data is unavailable right now; retry in a minute."
            : "Global market data could not be loaded (CoinGecko responded " + res.status + ").");
        }
        return data as (Market & { id?: string })[];
      })
      .then((data) => {
        if (!live) return;
        const next: Record<string, Market> = {};
        for (const token of TOKENS) {
          const row = data.find((d) => d.id === token.id);
          if (row) next[token.symbol] = row;
        }
        if (!Object.keys(next).length) throw new Error("CoinGecko returned no market rows for these tokens.");
        setMarkets(next);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (live) setError(cause instanceof Error ? cause.message : "Global market data is not loading right now.");
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [reloadNonce]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    const token = TOKENS.find((t) => t.symbol === selected);
    if (!token) return;
    fetch("https://api.coingecko.com/api/v3/coins/" + token.id + "/market_chart?vs_currency=usd&days=1")
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as { prices?: [number, number][] } | null;
        if (!res.ok || !data || !Array.isArray(data.prices)) {
          throw new Error(res.status === 429 ? "Chart unavailable: CoinGecko rate limit reached." : "Chart data could not be loaded.");
        }
        return data.prices.map((p) => p[1]);
      })
      .then((points) => { if (live) setSeriesState({ symbol: selected, points, error: null }); })
      .catch((cause: unknown) => {
        if (live) setSeriesState({ symbol: selected, points: [], error: cause instanceof Error ? cause.message : "Chart data could not be loaded." });
      });
    return () => { live = false; };
  }, [selected]);

  const width = 320;
  const height = 90;
  let path = "";
  if (series.length > 1) {
    const min = Math.min(...series);
    const max = Math.max(...series);
    const span = max - min || 1;
    path = series
      .map((value, index) => {
        const x = (index / (series.length - 1)) * width;
        const y = height - ((value - min) / span) * (height - 10) - 5;
        return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }

  return (
    <section>
      <h2 className="flex items-center gap-2 text-[18px] font-semibold"><Coins size={18} aria-hidden="true" className="text-mute" />Major Base-ecosystem tokens</h2>
      <p className="mt-1 text-[11.5px] leading-5 text-faint">
        A short curated list, not every tradeable token. Prices, market cap and 24h volume are global
        CoinGecko figures across all venues — not Base-only volume.
      </p>
      {loading ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[12px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" />Loading global market data…</p>
      ) : error ? (
        <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-gold">
          <TriangleAlert size={14} aria-hidden="true" />
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => { setLoading(true); setError(null); setReloadNonce((value) => value + 1); }} className="btn-secondary h-8 px-3 text-[12px]">
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </p>
      ) : null}
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {TOKENS.map((token) => {
          const open = selected === token.symbol;
          const m = markets[token.symbol];
          const change = m?.price_change_percentage_24h;
          const up = (change ?? 0) >= 0;
          return (
            <li key={token.symbol}>
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${token.name} (${token.symbol}) market details`}
                onClick={() => setSelected(open ? null : token.symbol)}
                className="flex w-full items-center gap-3 py-2.5 text-left"
              >
                <TokenIcon symbol={token.symbol} address={token.address} size={26} chain="base" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-paper">{token.name}</span>
                  <span className="num flex items-center gap-1 text-[11px] text-mute">
                    {change === undefined ? null : (
                      <span className={up ? "inline-flex items-center gap-1 text-emerald-400" : "inline-flex items-center gap-1 text-red-400"}>
                        {up ? <TrendingUp size={14} aria-hidden="true" /> : <TrendingDown size={14} aria-hidden="true" />}
                        {Math.abs(change).toFixed(2)}%
                      </span>
                    )}
                    {m?.market_cap ? <span>· cap {compact(m.market_cap)}</span> : null}
                  </span>
                </span>
                <span className="num shrink-0 text-[12.5px] text-body">
                  {m?.current_price === undefined ? "—" : usd(m.current_price)}
                </span>
                <ChevronDown size={16} aria-hidden="true" className={"shrink-0 text-faint transition " + (open ? "rotate-180" : "")} />
              </button>
              {open ? (
                <div className="pb-3">
                  {path ? (
                    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${token.symbol} price chart, last 24 hours`} className="h-[90px] w-full">
                      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-paper" />
                    </svg>
                  ) : seriesLoading ? (
                    <p role="status" className="flex items-center gap-2 text-[12px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" />Loading chart…</p>
                  ) : (
                    <p role="alert" className="flex items-center gap-2 text-[12px] text-gold"><TriangleAlert size={14} aria-hidden="true" />{seriesError ?? "No chart data returned for this token."}</p>
                  )}
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px]">
                    <div className="flex justify-between">
                      <dt className="flex items-center gap-1.5 text-mute"><ChartColumn size={14} aria-hidden="true" />24h volume (global)</dt>
                      <dd className="num text-paper">{m?.total_volume ? compact(m.total_volume) : "—"}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="flex items-center gap-1.5 text-mute"><Coins size={14} aria-hidden="true" />Market cap (global)</dt>
                      <dd className="num text-paper">{m?.market_cap ? compact(m.market_cap) : "—"}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="flex items-center gap-1.5 text-mute"><Landmark size={14} aria-hidden="true" />Base contract</dt>
                      <dd className="text-paper">{token.address ? "Listed below" : "—"}</dd>
                    </div>
                    {token.address ? (
                      <div className="flex justify-between gap-2">
                        <dt className="flex items-center gap-1.5 text-mute"><ScrollText size={14} aria-hidden="true" />Contract</dt>
                        <dd className="truncate font-mono text-paper">{token.address.slice(0, 6)}…{token.address.slice(-4)}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
