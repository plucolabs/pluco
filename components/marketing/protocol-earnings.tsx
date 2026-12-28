"use client";

import { useEffect, useState } from "react";
import { Coins, Percent, ShoppingBag, TrendingUp } from "lucide-react";
import { readMarketActivity, readMarketHead } from "@/lib/market/activity";
import { lifetimeFreshness } from "@/lib/market/indexer-core";
import {
  ACTIVITY_WINDOW_LABEL,
  PROTOCOL_EARNINGS_NOTE,
  protocolEarnings,
  type ProtocolEarnings,
} from "@/lib/market/collection-stats";
import { formatEth } from "@/lib/market/format";
import { useLifetimeIndex } from "@/lib/market/indexer";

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
  const [latestBlock, setLatestBlock] = useState<number | null>(null);
  const lifetime = useLifetimeIndex();

  useEffect(() => {
    let live = true;
    void readMarketHead()
      .then((head) => { if (live) setLatestBlock(head.latestBlock); })
      .catch(() => { if (live) setLatestBlock(null); });
    return () => { live = false; };
  }, []);

  // "Lifetime" only when coverage is complete, nothing was dropped or
  // failed to decode, the scan is fresh, and scannedTo has reached the
  // known chain head. Otherwise figures are through scannedTo / found
  // so far, and the coverage line below says exactly that.
  const freshness = lifetimeFreshness(lifetime.cache, latestBlock);
  const showLifetime = lifetime.complete && (freshness.behindBlocks === null || freshness.behindBlocks === 0);
  const droppedNote = freshness.droppedEvents > 0 || freshness.decodeFailures > 0
    ? ` ${freshness.droppedEvents} event${freshness.droppedEvents === 1 ? "" : "s"} dropped at the storage cap and ${freshness.decodeFailures} log${freshness.decodeFailures === 1 ? "" : "s"} failed to decode, so totals are found-so-far, not complete.`
    : "";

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
      value: ready ? ready.earnings.sales.toLocaleString("en-US") : "—",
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
              ? `No sales were read in the ${ACTIVITY_WINDOW_LABEL} (blocks ${ready.fromBlock.toLocaleString("en-US")}–${ready.toBlock.toLocaleString("en-US")}), so the fees and royalties credited in that window are 0 ETH. ${PROTOCOL_EARNINGS_NOTE}`
              : ready
                ? `Covering the ${ACTIVITY_WINDOW_LABEL} (blocks ${ready.fromBlock.toLocaleString("en-US")}–${ready.toBlock.toLocaleString("en-US")}). ${PROTOCOL_EARNINGS_NOTE}`
                : null}
      </p>

      <div className="mt-10 border-t border-line pt-8">
        <p className="eyebrow">{showLifetime ? "Lifetime totals" : freshness.completeThroughScannedTo ? `Lifetime through block ${lifetime.cache.scannedTo.toLocaleString("en-US")}` : "Lifetime totals (building)"}</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { value: lifetime.cache.events.length ? lifetime.stats.sales.toLocaleString("en-US") : "—", label: showLifetime ? "Lifetime sales" : "Sales found so far", icon: ShoppingBag },
            { value: lifetime.cache.events.length ? formatEth(lifetime.stats.volumeEth) + " ETH" : "—", label: showLifetime ? "Lifetime volume" : "Volume found so far", icon: TrendingUp },
            { value: lifetime.cache.events.length ? formatEth(lifetime.stats.feesEth) + " ETH" : "—", label: showLifetime ? "Marketplace fees credited" : "Marketplace fees credited (found so far)", icon: Percent },
            { value: lifetime.cache.events.length ? formatEth(lifetime.stats.royaltiesEth) + " ETH" : "—", label: showLifetime ? "Royalties credited to creators" : "Royalties credited to creators (found so far)", icon: Coins },
          ].map((item) => (
            <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
              <p className="num text-[28px] font-semibold leading-none tracking-[-0.04em] sm:text-[34px]">{item.value}</p>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] uppercase leading-5 tracking-[.18em] text-mute sm:justify-center">
                <item.icon size={14} aria-hidden="true" className="shrink-0" />
                {item.label}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-[720px] text-[12px] leading-6 text-faint" role="status">
          {showLifetime
            ? `Complete and current: every marketplace sale event from deployment block ${lifetime.cache.deploymentBlock?.toLocaleString("en-US")} to block ${lifetime.cache.scannedTo.toLocaleString("en-US")} has been read in this browser.${droppedNote}`
            : freshness.completeThroughScannedTo
              ? `Complete through block ${lifetime.cache.scannedTo.toLocaleString("en-US")}${freshness.behindBlocks ? `, which is ${freshness.behindBlocks.toLocaleString("en-US")} blocks behind the current head` : ""}${freshness.ageMs !== null && freshness.ageMs > 60_000 ? `; last scan update ${Math.round(freshness.ageMs / 60_000)}m ago` : ""}. Figures are lifetime through that block, not current lifetime totals.${lifetime.scanning ? " Scanning now…" : ""}${droppedNote}`
              : lifetime.cache.scannedTo >= lifetime.cache.scannedFrom
                ? `Partial coverage: blocks ${lifetime.cache.scannedFrom.toLocaleString("en-US")}–${lifetime.cache.scannedTo.toLocaleString("en-US")} read${lifetime.coverage !== null ? ` (${lifetime.coverage.toFixed(1)}% of the way back to deployment)` : ""}. Free RPC log limits mean the rest fills in over visits; figures above are found-so-far, not lifetime totals.${lifetime.scanning ? " Scanning now…" : ""}${droppedNote}`
                : lifetime.error
                  ? lifetime.error
                  : "Reading sale history from Base in chunks; recent-window figures above paint first."}
          {lifetime.error && lifetime.cache.scannedTo >= lifetime.cache.scannedFrom ? " " + lifetime.error : ""}
        </p>
      </div>
    </div>
  );
}
