"use client";

import { useEffect, useState } from "react";
import { Coins, Percent, ShoppingBag, TrendingUp } from "lucide-react";
import { readMarketActivity } from "@/lib/market/activity";
import {
  ACTIVITY_WINDOW_LABEL,
  PROTOCOL_EARNINGS_NOTE,
  protocolEarnings,
  type ProtocolEarnings,
} from "@/lib/market/collection-stats";
import { formatEth } from "@/lib/market/format";

type EarningsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; earnings: ProtocolEarnings; fromBlock: number; toBlock: number };

/**
 * What the protocol actually earned recently, from the fee and royalty
 * amounts recorded in the marketplace sale events themselves — the same
 * recent activity window as the rest of the site, labelled as such.
 * Lifetime totals would need an indexer and are not claimed. A failed read
 * shows dashes (unknown), never zero-as-fact; zero only appears when the
 * read succeeded and no sale was in the window, and the note says so.
 */
export function ProtocolEarningsSection() {
  const [state, setState] = useState<EarningsState>({ status: "loading" });

  useEffect(() => {
    let live = true;
    void readMarketActivity()
      .then((page) => {
        if (!live) return;
        setState({
          status: "ready",
          earnings: protocolEarnings(page.events),
          fromBlock: page.fromBlock,
          toBlock: page.toBlock,
        });
      })
      .catch(() => {
        if (live) setState({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, []);

  const ready = state.status === "ready" ? state : null;
  const eth = (value: number | undefined) =>
    value === undefined ? "—" : formatEth(value) + " ETH";

  const items = [
    {
      value: ready ? ready.earnings.sales.toLocaleString() : "—",
      label: "Sales in window",
      icon: ShoppingBag,
    },
    {
      value: eth(ready?.earnings.volumeEth),
      label: "Sale volume in window",
      icon: TrendingUp,
    },
    {
      value: eth(ready?.earnings.feesEth),
      label: "Marketplace fees credited to treasury in window",
      icon: Percent,
    },
    {
      value: eth(ready?.earnings.royaltiesEth),
      label: "Royalties credited to creators in window",
      icon: Coins,
    },
  ];

  return (
    <div>
      <p className="eyebrow">Protocol earnings</p>
      <h2 className="mt-4 max-w-[560px] text-[24px] leading-[1.12] sm:text-[30px]">
        Fees earned, read from the sale events.
      </h2>
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
            <p className="num text-[28px] font-semibold leading-none tracking-[-0.04em] sm:text-[34px]">
              {item.value}
            </p>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] uppercase leading-5 tracking-[.18em] text-mute sm:justify-center">
              <item.icon size={14} aria-hidden="true" className="shrink-0" />
              {item.label}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-4 max-w-[720px] text-[12px] leading-6 text-faint" role="status">
        {state.status === "loading"
          ? `Reading marketplace activity for the ${ACTIVITY_WINDOW_LABEL}…`
          : state.status === "error"
            ? `Couldn't read marketplace activity right now, so earnings for the ${ACTIVITY_WINDOW_LABEL} are unknown — shown as —, not zero.`
            : ready && ready.earnings.sales === 0
              ? `No sales were read in the ${ACTIVITY_WINDOW_LABEL} (blocks ${ready.fromBlock.toLocaleString()}–${ready.toBlock.toLocaleString()}), so the fees and royalties credited in that window are 0 ETH. ${PROTOCOL_EARNINGS_NOTE}`
              : ready
                ? `Covering the ${ACTIVITY_WINDOW_LABEL} (blocks ${ready.fromBlock.toLocaleString()}–${ready.toBlock.toLocaleString()}). ${PROTOCOL_EARNINGS_NOTE}`
                : null}
      </p>
    </div>
  );
}
