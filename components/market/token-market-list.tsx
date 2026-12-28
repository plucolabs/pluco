"use client";

/**
 * Curated Base tokens with live prices: DexScreener Base-pool prices
 * polled every 20 seconds (CoinGecko fills 24h-change gaps), shared
 * with the trade page through lib/token-prices. Market cap/volume are
 * the deepest Base pool's figures. Tapping a token opens its 24h
 * CoinGecko chart where one exists.
 */

import { useEffect, useState } from "react";
import { ChartColumn, ChevronDown, Coins, Landmark, Loader2, ScrollText, TriangleAlert } from "lucide-react";
import { TokenIcon } from "@/components/ui/token-icon";
import Link from "next/link";
import { CURATED_TOKENS, tokenBySlug, tokenPagePath } from "@/lib/tokens";
import { COINGECKO_ID_BY_ADDRESS, priceFor, useTokenPrices } from "@/lib/token-prices";
import { Change24h, LiveIndicator, LivePrice } from "@/components/market/live-price";

type Token = { symbol: string; name: string; id?: string; address: string };

const TOKENS: Token[] = CURATED_TOKENS.map((token) => ({
  symbol: token.symbol,
  name: token.name,
  id: COINGECKO_ID_BY_ADDRESS[token.address.toLowerCase()],
  address: token.address,
}));

function compact(value: number) {
  return "$" + value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 });
}

export function TokenMarketList() {
  const priceFeed = useTokenPrices();
  const [clock, setClock] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [seriesState, setSeriesState] = useState<{ symbol: string | null; points: number[]; error: string | null } | null>(null);
  const series = seriesState?.symbol === selected ? seriesState.points : [];
  const seriesError = seriesState?.symbol === selected ? seriesState.error : null;
  const seriesLoading = selected !== null && seriesState?.symbol !== selected;

  useEffect(() => {
    queueMicrotask(() => setClock(Date.now()));
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    const token = TOKENS.find((t) => t.symbol === selected);
    if (!token) return;
    if (!token.id) {
      queueMicrotask(() => { if (live) setSeriesState({ symbol: selected, points: [], error: "No global chart exists for this token yet; its live Base price above is real." }); });
      return () => { live = false; };
    }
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
        Native ETH, wrapped/staked ETH, stablecoins and major Base tokens. Prices update
        live from Base pools every 20 seconds.
      </p>
      <p className="mt-1.5"><LiveIndicator feed={priceFeed} now={clock} /></p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {TOKENS.map((token) => {
          const open = selected === token.symbol;
          const live = priceFor(priceFeed, token.address);
          return (
            <li key={token.symbol}>
              <div className="flex w-full items-center gap-3 py-2.5">
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${token.name} (${token.symbol}) market details`}
                onClick={() => setSelected(open ? null : token.symbol)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <TokenIcon symbol={token.symbol} address={token.address} size={40} chain="base" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-paper">{token.name}</span>
                  <span className="num flex items-center gap-1 text-[11px] text-mute">
                    <Change24h price={live} />
                    {live?.marketCap ? <span>· cap {compact(live.marketCap)}</span> : null}
                  </span>
                </span>
                <LivePrice price={live} className="shrink-0 text-[12.5px] text-body" />
                <ChevronDown size={16} aria-hidden="true" className={"shrink-0 text-faint transition " + (open ? "rotate-180" : "")} />
              </button>
              {tokenBySlug(token.symbol) ? (
                <Link href={tokenPagePath(tokenBySlug(token.symbol)!)}
                  aria-label={token.symbol + " price and data"}
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-mute hover:text-paper">
                  <ChartColumn size={16} aria-hidden="true" />
                </Link>
              ) : null}
              </div>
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
                      <dt className="flex items-center gap-1.5 text-mute"><ChartColumn size={14} aria-hidden="true" />24h volume (Base pool)</dt>
                      <dd className="num text-paper">{live?.volume24h ? compact(live.volume24h) : "—"}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="flex items-center gap-1.5 text-mute"><Coins size={14} aria-hidden="true" />Market cap</dt>
                      <dd className="num text-paper">{live?.marketCap ? compact(live.marketCap) : "—"}</dd>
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
