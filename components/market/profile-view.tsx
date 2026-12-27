"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Activity, ArrowUpRight, Grid2X2, ListFilter, Loader2, Wallet } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { useWallet } from "@/components/account/wallet-provider";
import { ItemGrid } from "@/components/market/item-card";
import { ActivityTable } from "@/components/market/activity-table";
import { compact, formatEth, shortAddress } from "@/lib/market/format";
import { isAddress } from "@/lib/chain-config";
import type { ActivityEvent, MarketItem } from "@/lib/market/types";
import { readMarketActivity } from "@/lib/market/activity";
import { readOwnedItems, type OwnedItemsResult } from "@/lib/market/owned";

type Tab = "collected" | "listed" | "created" | "activity";

type Shelf = {
  key: string;
  name: string;
  address: string | null;
  cover: string | null;
  count: number;
  floorEth: number | null;
  listedCount: number;
  itemCount: number | null;
};

export function ProfileView() {
  const params = useSearchParams();
  const { account } = useWallet();
  const address = (params.get("address") || account || "").trim().toLowerCase();
  const ownProfile = Boolean(account && account.toLowerCase() === address);
  const { loading: catalogLoading, catalog } = useCatalog();
  const [tab, setTab] = useState<Tab>("collected");
  const [owned, setOwned] = useState<OwnedItemsResult | null>(null);
  const [ownedLoading, setOwnedLoading] = useState(false);
  const [ownedError, setOwnedError] = useState("");
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [activityError, setActivityError] = useState("");

  const listed = useMemo(
    () => catalog ? catalog.items.filter((item) => item.seller?.toLowerCase() === address) : [],
    [catalog, address]
  );

  const shelves = useMemo<Shelf[]>(() => {
    const byKey = new Map<string, Shelf>();
    const add = (item: MarketItem, owned: boolean) => {
      const shelf = byKey.get(item.collectionKey) ?? {
        key: item.collectionKey,
        name: item.collectionName,
        address: item.collectionKey,
        cover: null,
        count: 0,
        floorEth: null,
        listedCount: 0,
        itemCount: null,
      };
      if (owned) shelf.count += 1;
      if (!shelf.cover && item.image) shelf.cover = item.image;
      byKey.set(item.collectionKey, shelf);
    };
    for (const item of owned?.items ?? []) add(item, true);
    for (const item of listed) add(item, false);
    for (const shelf of byKey.values()) {
      const summary = catalog?.collections.find((row) => row.key === shelf.key);
      if (summary) {
        shelf.floorEth = summary.floorEth;
        shelf.listedCount = summary.listedCount;
        shelf.itemCount = summary.itemCount;
        shelf.name = summary.name;
      }
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [owned, listed, catalog]);

  const created = useMemo(
    () => (catalog?.collections ?? []).filter((row) => row.artist?.toLowerCase() === address),
    [catalog, address]
  );

  useEffect(() => {
    if (!isAddress(address)) return;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      setOwnedLoading(true);
      setOwnedError("");
    });
    void readOwnedItems(address).then((result) => {
      if (!live) return;
      setOwned(result);
      setOwnedError(result.error ?? "");
    }).catch((cause: unknown) => {
      if (!live) return;
      setOwnedError(cause instanceof Error ? cause.message : "Could not read collection ownership from Base.");
    }).finally(() => {
      if (live) setOwnedLoading(false);
    });
    return () => { live = false; };
  }, [address]);

  useEffect(() => {
    if (!isAddress(address)) return;
    let live = true;
    void readMarketActivity().then((page) => {
      if (!live) return;
      setEvents(page.events.filter((event) => event.from?.toLowerCase() === address || event.to?.toLowerCase() === address));
      setActivityError("");
    }).catch((cause: unknown) => {
      if (!live) return;
      setEvents([]);
      setActivityError(cause instanceof Error ? cause.message : "Recent marketplace activity is unavailable.");
    });
    return () => { live = false; };
  }, [address]);

  if (!address) {
    return (
      <div className="mx-auto max-w-[620px] py-16 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-full border border-line bg-surface"><Wallet size={21} /></div>
        <p className="eyebrow mt-5">Your PLUCO portfolio</p>
        <h1 className="mt-3 text-[28px]">Your collection starts here.</h1>
<p className="mx-auto mt-3 max-w-[430px] text-[13px] leading-6 text-mute">Connect a wallet or use your device wallet to see NFTs held by your address, current listings and marketplace activity.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Link href="/connect" className="btn">Connect wallet</Link>
              <Link href="/wallet" className="btn btn-secondary">Use device wallet</Link>
            </div>
      </div>
    );
  }

  if (!isAddress(address)) return <p role="alert" className="text-[13px] text-gold">That is not a valid wallet address.</p>;

  const collected: MarketItem[] = owned?.items ?? [];
  const activeTabItems = tab === "collected" ? collected : listed;
  const loadingItems = tab === "collected" ? ownedLoading : catalogLoading;

  return (
    <div className="pb-12">
      <section className="relative overflow-hidden border-b border-line pb-7 pt-3">
        <div className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-white/[.035] blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="eyebrow">{ownProfile ? "Your portfolio" : "Collector profile"}</p>
            <div className="mt-3 flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-full border border-line bg-surface-2 font-mono text-[14px]">{address.slice(2, 4).toUpperCase()}</div>
              <div>
                <h1 className="font-mono text-[18px]">{shortAddress(address)}</h1>
                <p className="mt-1 text-[11px] text-mute">Base network · Public wallet profile</p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={"https://basescan.org/address/" + address} target="_blank" rel="noreferrer" className="btn-secondary text-[11.5px]">View on BaseScan <ArrowUpRight size={12} /></a>
            {ownProfile ? <Link href="/connect" className="btn-secondary text-[11.5px]">Wallet settings</Link> : null}
          </div>
        </div>
        <div className="relative mt-7 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
          {[
            { label: "Collected", value: ownedLoading ? "—" : String(collected.length) },
            { label: "Listed", value: catalogLoading ? "—" : String(listed.length) },
            { label: "Created", value: catalogLoading ? "—" : String(created.length) },
            { label: "Activity", value: String(events.length) },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-line bg-surface/80 px-3 py-3 sm:px-4">
              <p className="text-[10px] text-mute">{stat.label}</p>
              <p className="num mt-1 text-[21px] font-semibold tracking-tight">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-full border border-line bg-surface p-1" role="tablist" aria-label="Portfolio sections">
            {([
              ["collected", "Collected", Grid2X2],
              ["listed", "Listed", ListFilter],
              ["created", "Created", Grid2X2],
              ["activity", "Activity", Activity],
            ] as const).map(([value, label, Icon]) => (
              <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
                className={"inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] transition " + (tab === value ? "bg-paper text-ink" : "text-mute hover:text-paper")}>
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
          {ownProfile ? <Link href="/connect" className="text-[11.5px] text-mute hover:text-paper">Manage wallet <ArrowUpRight size={12} className="inline" /></Link> : null}
        </div>

        {tab === "activity" ? (
          <div className="mt-4">
            {activityError ? <p className="mb-3 text-xs text-mute">{activityError}</p> : null}
            <ActivityTable events={events} empty="No recent onchain marketplace events involve this address." />
          </div>
        ) : tab === "created" ? (
          <div className="mt-4">
            {catalogLoading ? (
              <div className="flex items-center gap-3 py-12 text-[13px] text-faint"><Loader2 size={14} className="animate-spin" /> Reading created collections from Base…</div>
            ) : created.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {created.map((row) => {
                  const cover = (catalog?.items ?? []).find((i) => i.collectionKey === row.key && i.image)?.image ?? null;
                  return (
                    <Link key={row.key} href={"/collections/" + (row.address ?? row.key) + "/"} className="lift group flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 focus-ring">
                      <span className="size-14 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-2">
                        {cover ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cover} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                        ) : (
                          <span className="grid size-full place-items-center text-[18px] font-semibold uppercase text-paper">{row.name.slice(0, 1)}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-paper">{row.name}</span>
                        <span className="num mt-0.5 block text-[12px] text-mute">
                          {row.category} · {row.itemCount === null ? "—" : compact(row.itemCount)} items · {compact(row.listedCount)} listed
                          {row.floorEth !== null ? " · floor " + formatEth(row.floorEth) + " ETH" : ""}
                        </span>
                      </span>
                      <ArrowUpRight size={15} className="shrink-0 text-faint group-hover:text-paper" />
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-line bg-surface px-5 py-12 text-center">
                <p className="text-[14px] font-medium">No collections created by this address</p>
                <p className="mt-2 text-[12px] text-mute">Collections registered on Base by this wallet appear here.</p>
                {ownProfile ? <Link href="/studio" className="btn-secondary mt-5">Open Creator Studio</Link> : null}
              </div>
            )}
          </div>
        ) : (
          <>
          {tab === "collected" && shelves.length ? (
            <div className="mt-5">
              <h2 className="text-[15px] font-semibold">Collections</h2>
              <div className="scrollbar-hide -mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-1">
                {shelves.map((shelf) => (
                  <Link key={shelf.key} href={"/collections/" + shelf.key + "/"} className="lift group w-[220px] shrink-0 overflow-hidden rounded-2xl border border-line bg-surface focus-ring">
                    <span className="block aspect-[16/9] overflow-hidden bg-surface-2">
                      {shelf.cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={shelf.cover} alt="" loading="lazy" decoding="async" className="size-full object-cover transition duration-500 group-hover:scale-[1.04]" />
                      ) : (
                        <span className="grid size-full place-items-center text-[24px] font-semibold uppercase text-paper">{shelf.name.slice(0, 1)}</span>
                      )}
                    </span>
                    <span className="block p-3.5">
                      <span className="block truncate text-[13.5px] font-semibold text-paper">{shelf.name}</span>
                      <span className="num mt-0.5 block text-[12px] text-mute">
                        {compact(shelf.count)} owned
                        {shelf.floorEth !== null ? " · floor " + formatEth(shelf.floorEth) + " ETH" : ""}
                        {" · "}{compact(shelf.listedCount)} listed
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          <div className="mt-4">
            {loadingItems ? (
              <div className="flex items-center gap-3 py-12 text-[13px] text-faint"><Loader2 size={14} className="animate-spin" /> Reading verified ownership from Base…</div>
            ) : activeTabItems.length ? (
              <ItemGrid items={activeTabItems} />
            ) : (
              <div className="rounded-2xl border border-line bg-surface px-5 py-12 text-center">
                <p className="text-[14px] font-medium">{tab === "collected" ? "No collected NFTs found" : "No active listings"}</p>
                <p className="mt-2 text-[12px] text-mute">{tab === "collected" ? "PLUCO checks registered collections on Base for tokens currently owned by this address." : "NFTs you list for sale on PLUCO will appear here."}</p>
                <Link href="/explore" className="btn-secondary mt-5">Explore NFTs</Link>
              </div>
            )}
            {tab === "collected" && owned?.partial ? <p className="mt-3 text-[11px] leading-5 text-mute">Some registered collections exceed the current direct-scan limit. This view may not include every token in those collections.</p> : null}
            {tab === "collected" && owned?.unsupportedCollections ? <p className="mt-2 text-[11px] leading-5 text-mute">{owned.unsupportedCollections} registered collection(s) do not expose a supported minted-supply counter and could not be enumerated.</p> : null}
            {ownedError ? <p role="alert" className="mt-3 text-[11px] text-gold">{ownedError}</p> : null}
          </div>
          </>
        )}
      </section>
    </div>
  );
}
