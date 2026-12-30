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
import { lifetimeLabelling } from "@/lib/market/structure-core";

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
  // Heading, stat labels and the zero-event case all derive from one
  // labelling decision, so they cannot contradict each other: a complete
  // scan with no sales is a measured 0, a partial scan with no sales yet
  // is unknown ("—"), and "through last update" is never bare "lifetime".
  const labelling = lifetimeLabelling({
    complete: lifetime.complete,
    completeThroughScannedTo: freshness.completeThroughScannedTo,
    current: freshness.behindBlocks === null || freshness.behindBlocks === 0,
  });
  const lifetimeValue = (value: string) =>
    lifetime.cache.events.length || labelling.zeroIsMeasured ? value : "—";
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
      <h2 className="mt-4 max-w-[560px] text-[21px] leading-[1.12] sm:text-[26px]">
        Fees earned, read from the sale events.
      </h2>
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
            <p className="num text-[24px] font-semibold leading-none tracking-[-0.04em] sm:text-[30px]">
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
              ? `No sales were read in the ${ACTIVITY_WINDOW_LABEL}, so the fees and royalties credited in that window are 0 ETH. ${PROTOCOL_EARNINGS_NOTE}`
              : ready
                ? `Covering the ${ACTIVITY_WINDOW_LABEL}. ${PROTOCOL_EARNINGS_NOTE}`
                : null}
      </p>

      <div className="mt-10 border-t border-line pt-8">
        <p className="eyebrow">{labelling.heading}</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { value: lifetimeValue(lifetime.stats.sales.toLocaleString("en-US")), label: (showLifetime ? "Lifetime sales" : "Sales") + labelling.statSuffix, icon: ShoppingBag },
            { value: lifetimeValue(formatEth(lifetime.stats.volumeEth) + " ETH"), label: (showLifetime ? "Lifetime volume" : "Volume") + labelling.statSuffix, icon: TrendingUp },
            { value: lifetimeValue(formatEth(lifetime.stats.feesEth) + " ETH"), label: "Marketplace fees credited" + labelling.statSuffix, icon: Percent },
            { value: lifetimeValue(formatEth(lifetime.stats.royaltiesEth) + " ETH"), label: "Royalties credited to creators" + labelling.statSuffix, icon: Coins },
          ].map((item) => (
            <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
              <p className="num text-[24px] font-semibold leading-none tracking-[-0.04em] sm:text-[30px]">{item.value}</p>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] uppercase leading-5 tracking-[.18em] text-mute sm:justify-center">
                <item.icon size={14} aria-hidden="true" className="shrink-0" />
                {item.label}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-[720px] text-[12px] leading-6 text-faint" role="status">
          {showLifetime
            ? `Complete and current: every marketplace sale since deployment has been read.${droppedNote}`
            : freshness.completeThroughScannedTo
              ? `Complete through the last update${freshness.ageMs !== null && freshness.ageMs > 60_000 ? `, ${Math.round(freshness.ageMs / 60_000)}m ago` : ""}. Figures are lifetime through that point.${lifetime.scanning ? " Updating…" : ""}${droppedNote}`
              : lifetime.cache.scannedTo >= lifetime.cache.scannedFrom
                ? `Partial history so far${lifetime.coverage !== null ? ` (${lifetime.coverage.toFixed(1)}% of the way back to deployment)` : ""}; the rest fills in over visits. Figures above are found-so-far, not lifetime totals.${lifetime.scanning ? " Updating…" : ""}${droppedNote}`
                : lifetime.error
                  ? lifetime.error
                  : "Reading sale history; recent-window figures above paint first."}
          {lifetime.error && lifetime.cache.scannedTo >= lifetime.cache.scannedFrom ? " " + lifetime.error : ""}
        </p>
      </div>
    </div>
  );
}
