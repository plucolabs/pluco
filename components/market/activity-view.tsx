"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, History, LayoutGrid, Loader2, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { ACTIVITY_KIND_ICONS } from "@/components/ui/market-icons";
import { ActivityTable } from "@/components/market/activity-table";
import { Segmented } from "@/components/market/toolbar";
import { readMarketActivity, MarketActivityPage } from "@/lib/market/activity";
import { explainRpcError } from "@/lib/rpc";
import { ActivityEvent } from "@/lib/market/types";
import { countActivityByKind, filterActivity, type ActivityKindFilter } from "@/lib/market/activity-utils";
import { ACTIVITY_WINDOW_LABEL } from "@/lib/market/collection-stats";

type KindFilter = ActivityKindFilter;

export function ActivityView() {
  const [page, setPage] = useState<MarketActivityPage | null>(null);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [olderLoading, setOlderLoading] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [visible, setVisible] = useState(40);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let live = true;
    void readMarketActivity().then((result) => {
      if (!live) return;
      setPage((current) => current && reloadNonce > 0 ? { ...result, fromBlock: Math.min(result.fromBlock, current.fromBlock) } : result);
      // Merge so a retry/refresh never drops older windows already loaded.
      setEvents((current) => {
        if (!current.length) return result.events;
        const seen = new Set(result.events.map((event) => event.id));
        return [...result.events, ...current.filter((event) => !seen.has(event.id))];
      });
      setError("");
    }).catch((cause: unknown) => {
        if (live) setError(explainRpcError(cause));
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [reloadNonce]);

  const filtered = useMemo(() => filterActivity(events, kind), [events, kind]);
  const counts = useMemo(() => countActivityByKind(events), [events]);

  async function loadOlder() {
    if (!page || page.fromBlock <= page.deploymentBlock) return;
    setOlderLoading(true);
    setError("");
    try {
      const older = await readMarketActivity(page.fromBlock - 1);
      // Older page is entirely earlier blocks, so appending preserves
      // block + log-index order; dedupe by event id.
      setEvents((current) => {
        const seen = new Set(current.map((event) => event.id));
        return [...current, ...older.events.filter((event) => !seen.has(event.id))];
      });
      setPage({ ...older, toBlock: page.toBlock });
    } catch (cause) {
          setError(explainRpcError(cause));
    } finally {
      setOlderLoading(false);
    }
  }

  if (loading && !page) {
    return <div className="flex items-center gap-3 text-[13px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading marketplace events from Base…</div>;
  }

  if (error && !page) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2.5 border border-line bg-surface px-4 py-3 text-[12.5px] text-body">
        <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1">Marketplace events could not be read from Base. {error}</span>
        <button type="button" onClick={() => { setLoading(true); setError(""); setReloadNonce((value) => value + 1); }} className="btn-secondary shrink-0 px-3 text-[12px]"><RefreshCw size={14} aria-hidden="true" /> Retry</button>
      </p>
    );
  }

  return (
    <div>
      {page ? <p className="mb-4 flex items-start gap-1.5 text-[11px] leading-5 text-faint"><ShieldCheck size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Marketplace deployment checked against its contract address · showing blocks {page.fromBlock.toLocaleString("en-US")}–{page.toBlock.toLocaleString("en-US")} (each read covers the {ACTIVITY_WINDOW_LABEL}; use “Load older events” for earlier windows back to deployment block {page.deploymentBlock.toLocaleString("en-US")}) · {events.length.toLocaleString("en-US")} events loaded, newest first by block and log index. Events outside the loaded range are not shown.</span></p> : null}
      {error ? (
        <p role="alert" className="mb-4 flex flex-wrap items-center gap-2.5 border border-line bg-surface px-4 py-3 text-[12.5px] text-body">
          <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => { setError(""); setReloadNonce((value) => value + 1); }} className="btn-secondary shrink-0 px-3 text-[12px]">
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </p>
      ) : null}
      <Segmented<KindFilter>
        label="Event type"
        value={kind}
        onChange={(next) => { setKind(next); setVisible(40); }}
        options={[
              { key: "all", label: "All", count: events.length, icon: LayoutGrid },
              { key: "list", label: "Listings", count: counts.list, icon: ACTIVITY_KIND_ICONS.list },
              { key: "update", label: "Price updates", count: counts.update, icon: ACTIVITY_KIND_ICONS.update },
              { key: "sale", label: "Sales", count: counts.sale, icon: ACTIVITY_KIND_ICONS.sale },
              { key: "offer", label: "Offers", count: counts.offer, icon: ACTIVITY_KIND_ICONS.offer },
              { key: "cancel", label: "Delisted", count: counts.cancel, icon: ACTIVITY_KIND_ICONS.cancel },
        ]}
      />
      <div className="mt-4">
        <ActivityTable events={filtered.slice(0, visible)} empty="No matching marketplace events were found in the loaded Base block range." />
      </div>
      {visible < filtered.length ? (
        <div className="mt-6 flex justify-center">
          <button type="button" onClick={() => setVisible((value) => value + 40)} className="btn btn-secondary text-[12px]"><ChevronDown size={14} aria-hidden="true" />Load {Math.min(40, filtered.length - visible)} more of {filtered.length}</button>
        </div>
      ) : null}
      {page && page.fromBlock > page.deploymentBlock ? (
        <div className="mt-6 flex justify-center">
          <button type="button" disabled={olderLoading} onClick={() => void loadOlder()} className="btn btn-secondary text-[12px] disabled:opacity-50">{olderLoading ? <><Loader2 size={14} aria-hidden="true" className="animate-spin" />Reading older events…</> : <><History size={14} aria-hidden="true" />Load older events</>}</button>
        </div>
      ) : null}
      <p className="mt-6 text-[11px] leading-5 text-faint">Events are decoded from the configured marketplace contracts on Base, one {ACTIVITY_WINDOW_LABEL} window at a time. Prices and timestamps come from event logs and their mined blocks. The feed does not synthesize sales or treat current listings as historical events.</p>
    </div>
  );
}
