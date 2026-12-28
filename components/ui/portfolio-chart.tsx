"use client";

/**
 * Wallet value chart: the recorded total over 1D / 1W / 1M as a filled line on the dot grid.
 */

import { useState } from "react";
import { ChartLine } from "lucide-react";
import { pointsSince, type ValuePoint } from "@/lib/wallet/history";
import { formatUsdValue } from "@/lib/market/format";

const RANGES = ["1D", "1W", "1M"] as const;

export function PortfolioChart({ points }: { points: ValuePoint[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>("1D");
  const series = pointsSince(points, range);
  const width = 340;
  const height = 160;

  let path = "";
  if (series.length > 1) {
    const values = series.map((p) => p.usd);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const t0 = series[0].t;
    const t1 = series[series.length - 1].t;
    const tSpan = t1 - t0 || 1;
    path = series
      .map((p, index) => {
        const x = ((p.t - t0) / tSpan) * width;
        const y = height - ((p.usd - min) / span) * (height - 12) - 6;
        return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }

  return (
    <div className="py-2">
      <div className="grid-noise relative h-[160px] w-full opacity-90">
        {path ? (
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`Wallet value over the last ${range}`} className="relative h-full w-full">
            <path d={`${path} L${width},${height} L0,${height} Z`} fill="rgba(255,255,255,0.06)" stroke="none" />
            <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-paper" />
          </svg>
        ) : (
          <p className="relative flex h-full flex-col items-center justify-center gap-2 text-[12px] text-faint">
            <ChartLine size={18} aria-hidden="true" />
            Value history builds as you open the wallet.
          </p>
        )}
      </div>
      {series.length > 1 ? (
        <div className="num mt-2 flex flex-wrap justify-between gap-2 text-[11px] text-mute">
          <span>{new Date(series[0].t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {formatUsdValue(series[0].usd, { minimumFractionDigits: 0, maximumFractionDigits: 2 }) ?? "—"}</span>
          <span>{new Date(series[series.length - 1].t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {formatUsdValue(series[series.length - 1].usd, { minimumFractionDigits: 0, maximumFractionDigits: 2 }) ?? "—"}</span>
        </div>
      ) : null}
      <p className="mt-1 text-[11px] text-faint">ETH value only — token balances are not included in this history.</p>
      <div className="mt-3 flex gap-2">
        {RANGES.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setRange(option)}
            aria-pressed={range === option}
            aria-label={`Show last ${option}`}
            className={
              range === option
                ? "inline-flex min-h-11 items-center rounded-full border border-paper px-4 py-1 text-[12px] text-paper"
                : "inline-flex min-h-11 items-center rounded-full border border-line px-4 py-1 text-[12px] text-mute"
            }
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
