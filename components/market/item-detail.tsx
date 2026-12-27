"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BrowserProvider, Contract, Interface } from "ethers";
import { Activity, ArrowLeft, ArrowUpRight, ChartLine, Check, CheckCheck, ChevronRight, Compass, Copy, ExternalLink, Gem, Hash, Info, Landmark, Layers, Loader2, ScrollText, SearchX, Share2, Shapes, ShoppingBag, Tag, TriangleAlert, Users, Wallet } from "lucide-react";
import { EmptyState } from "@/components/ui/market-icons";
import { useCatalog } from "@/lib/market/use-catalog";
import { loadItemById } from "@/lib/market/catalog";
import { ethLabel, formatEth, shortAddress } from "@/lib/market/format";
import { traitShare } from "@/lib/market/rarity";
import { ActivityEvent, MarketItem } from "@/lib/market/types";
import { readMarketActivity } from "@/lib/market/activity";
import { OwnershipHistory } from "@/components/market/ownership-history";
import { ActivityTable } from "@/components/market/activity-table";
import { PriceSpark } from "@/components/market/price-chart";
import { useWallet } from "@/components/account/wallet-provider";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { basescanAddress } from "@/lib/onchain";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { ListingManager } from "@/components/market/listing-manager";
import { OfferPanel } from "@/components/market/offer-panel";

const marketInterface = new Interface(["function buy(uint256 listingId)"]);

function TraitGrid({ item, siblings }: { item: MarketItem; siblings: MarketItem[] }) {
  if (!item.traits.length) {
        return (
          <EmptyState icon={Shapes} className="rounded-2xl border border-line bg-surface px-4 py-6">
            <p className="mt-3 text-[12.5px] text-mute">This token publishes no attributes in its metadata.</p>
          </EmptyState>
        );
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {item.traits.map((trait) => {
        const share = traitShare(siblings, trait);
        return (
              <div key={trait.type + trait.value} className="rounded-xl border border-line bg-surface px-4 py-3 transition hover:border-accent/50">
            <p className="text-[10px] uppercase tracking-[.16em] text-faint">{trait.type}</p>
            <p className="mt-1 truncate text-[13px] text-paper">{trait.value}</p>
            <p className="num mt-0.5 flex items-center gap-1 text-[11px] text-mute"><Users size={14} aria-hidden="true" className="text-faint" />{share === null ? "—" : share.toFixed(1) + "% have this"}</p>
          </div>
        );
      })}
    </div>
  );
}

export function ItemDetail({ id: idProp }: { id?: string } = {}) {
  const params = useSearchParams();
  const id = (idProp || params.get("id") || "").trim();
  const { loading, catalog, error } = useCatalog();
  const { account, provider, switchChain } = useWallet();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [purchaseComplete, setPurchaseComplete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);

      const catalogItem = useMemo(() => catalog?.items.find((row) => row.id === id) ?? null, [catalog, id]);
      const [resolvedItem, setResolvedItem] = useState<{ id: string; item: MarketItem | null } | null>(null);
      const isTokenId = /^0x[a-fA-F0-9]{40}:\d+$/.test(id);

      // Tokens that are owned but not listed are not in the listing catalog; read them from chain.
      useEffect(() => {
        if (loading || catalogItem || !isTokenId) return;
        let live = true;
        void loadItemById(id).then((row) => {
          if (live) setResolvedItem({ id, item: row });
        }).catch(() => {
          if (live) setResolvedItem({ id, item: null });
        });
        return () => { live = false; };
      }, [loading, catalogItem, isTokenId, id]);

      const item = catalogItem ?? (resolvedItem && resolvedItem.id === id ? resolvedItem.item : null);
      const pendingResolve = !loading && !item && isTokenId && !(resolvedItem && resolvedItem.id === id);
      const siblings = useMemo(
        () => (item && catalog ? catalog.items.filter((row) => row.collectionKey === item.collectionKey) : []),
        [catalog, item]
      );
      const collection = useMemo(
        () => (item && catalog ? catalog.collections.find((row) => row.key === item.collectionKey) ?? null : null),
        [catalog, item]
      );
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [activityError, setActivityError] = useState("");
  const itemId = item?.id;

  useEffect(() => {
    if (!itemId) return;
    let live = true;
    void readMarketActivity().then((page) => {
      if (!live) return;
      setEvents(page.events.filter((event) => event.itemId === itemId));
      setActivityError("");
    }).catch((cause: unknown) => {
      if (!live) return;
      setEvents([]);
      setActivityError(cause instanceof Error ? cause.message : "Recent onchain activity is unavailable.");
    });
    return () => { live = false; };
  }, [itemId]);

  // Navigating to another item clears purchase feedback during render, which
  // avoids a state-resetting effect.
  const [renderedId, setRenderedId] = useState(id);
  if (renderedId !== id) {
    setRenderedId(id);
    setNotice("");
    setTransactionHash("");
    setPurchaseComplete(false);
  }

  async function buy() {
    if (!item || item.listingId === null || item.priceWei === null) return;
    if (!provider || !account) { setNotice("Connect a wallet to buy this piece."); return; }
    setBusy(true);
    setNotice("");
    setTransactionHash("");
    try {
      const config = await loadChainConfig();
      const settlementMarketplace = item.listingMarketplace || config.marketplace;
      if (!settlementMarketplace || config.chainId !== BASE_MAINNET) throw new Error("Marketplace configuration is not valid for Base.");
      await switchChain(BASE_MAINNET);
      const wallet = new BrowserProvider(provider as never);
      const signer = await wallet.getSigner();
      if (config.registry) {
        const registry = new Contract(config.registry, ["function isActive(address) view returns (bool)"], wallet);
        const active = await registry.isActive(item.collectionKey);
        if (!active) throw new Error("Collection is delisted in the registry. Purchase aborted.");
      }
      const data = marketInterface.encodeFunctionData("buy", [item.listingId]);
      const tx = {
        from: account,
        to: settlementMarketplace,
        data,
        value: "0x" + BigInt(item.priceWei).toString(16),
      };
      await provider.request({ method: "eth_call", params: [tx, "latest"] });
      const sent = await signer.sendTransaction(tx);
      setTransactionHash(sent.hash);
      setNotice("Transaction submitted.");
      const receipt = await sent.wait();
      if (!receipt || receipt.status !== 1) throw new Error("Purchase transaction was not confirmed successfully.");
      setPurchaseComplete(true);
      setNotice("Purchase confirmed.");
    } catch (err) {
      const code = (err as { code?: number }).code;
      setNotice(code === 4001 ? "Transaction cancelled in wallet." : err instanceof Error ? err.message : "Transaction failed.");
    } finally {
      setBusy(false);
    }
  }

      if (loading || pendingResolve) {
        return <div className="flex items-center gap-3 text-[13px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading this item…</div>;
      }

  if (!item) {
    return (
      <EmptyState icon={SearchX} className="items-start text-left">
        <p className="eyebrow mt-4">Not found</p>
        <h1 className="mt-3 text-[26px]">No item at that id.</h1>
        <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-body">{error ?? "The id does not match anything in the current catalog."}</p>
        <Link href="/explore" className="btn mt-5 text-[12px]"><ArrowLeft size={14} aria-hidden="true" />Back to explore</Link>
      </EmptyState>
    );
  }

  return (
    <article>
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[12px] text-faint">
        <Link href="/explore" className="inline-flex items-center gap-1.5 hover:text-paper"><Compass size={14} aria-hidden="true" />Explore</Link>
        <ChevronRight size={14} aria-hidden="true" />
        {collection?.address ? (
          <Link href={"/collections/" + collection.address + "/"} className="hover:text-paper">{item.collectionName}</Link>
        ) : (
          <span className="text-mute">{item.collectionName}</span>
        )}
        <ChevronRight size={14} aria-hidden="true" />
        <span className="num inline-flex items-center gap-1 text-paper" aria-current="page"><Hash size={14} aria-hidden="true" />{item.tokenId}</span>
      </nav>

          <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
            <div>
              <div className="relative aspect-square overflow-hidden rounded-3xl border border-line bg-surface-2">
            {item.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- marketplace art comes from arbitrary gateways
              <img src={item.image} alt={item.name} fetchPriority="high" decoding="async" className="h-full w-full object-contain" />
            ) : (
              <ArtworkUnavailable label={item.name} />
            )}
          </div>

          <div className="mt-8">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-[15px] font-medium"><Shapes size={16} aria-hidden="true" className="text-mute" />Traits</h2>
              {item.rarityRank !== null ? <p className="num inline-flex items-center gap-1.5 text-[11.5px] text-faint"><Gem size={14} aria-hidden="true" />Rarity rank {item.rarityRank} of {siblings.length}</p> : null}
            </div>
            <div className="mt-3"><TraitGrid item={item} siblings={siblings} /></div>
          </div>

          <OwnershipHistory collection={item.collectionKey} tokenId={item.tokenId} />

          <div className="mt-8">
            <h2 className="flex items-center gap-2 text-[15px] font-medium"><Activity size={16} aria-hidden="true" className="text-mute" />Recent activity</h2>
            <div className="mt-3">
              {activityError ? <p role="alert" className="mb-3 flex items-center gap-2 text-xs text-mute"><TriangleAlert size={14} aria-hidden="true" />{activityError}</p> : null}<ActivityTable events={events} empty="No recent onchain events for this token. See the full activity feed for older records." />
            </div>
          </div>
        </div>

        <div className="lg:sticky lg:top-[80px] lg:self-start">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.2em] text-faint"><Layers size={14} aria-hidden="true" />{item.collectionName}</p>
              <h1 className="mt-2 text-[30px] leading-tight">{item.name}</h1>

          <p className="mt-2 flex items-center gap-2 text-[12px] text-mute">
            <span className="inline-flex items-center gap-1 border border-line-strong px-1.5 py-0.5 text-[10px] uppercase tracking-[.12em] text-paper"><Landmark size={14} aria-hidden="true" />On Base</span>
            <span className="num inline-flex items-center gap-1"><Hash size={14} aria-hidden="true" />Token {item.tokenId}</span>
          </p>

              <div className="mt-5 rounded-2xl border border-line bg-surface p-5">
                <p className="flex items-center gap-1.5 text-[11px] text-faint"><Tag size={14} aria-hidden="true" />Current price</p>
                <p className="num mt-1 text-[30px] font-semibold text-paper">{item.priceEth === null ? "Not listed" : formatEth(item.priceEth) + " ETH"}</p>
            {item.seller ? <p className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-faint"><Wallet size={14} aria-hidden="true" />seller {shortAddress(item.seller)}</p> : null}

            <div className="mt-4 flex flex-col gap-2">
              {item.priceEth === null ? (
                <p className="flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>Nothing is listed for this token. Offers are unavailable until the unified onchain offer system is deployed and verified.</span>
                </p>
              ) : item.listingId === null ? (
                <p className="flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>This token has no active marketplace listing and cannot be purchased here.</span>
                </p>
              ) : (
                <button type="button" onClick={() => void buy()} disabled={busy || purchaseComplete} className="btn justify-center text-[12.5px] disabled:opacity-50">
                  {busy ? <><Loader2 size={14} aria-hidden="true" className="animate-spin" />Buying…</> : purchaseComplete ? <><CheckCheck size={14} aria-hidden="true" />Purchased</> : <><ShoppingBag size={14} aria-hidden="true" />Buy now</>}
                </button>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { void navigator.clipboard?.writeText(item.id); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                  className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]"
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copied" : "Copy id"}
                </button>
                <button
                  type="button"
                  aria-label="Share this item"
                  onClick={() => {
                    const url = window.location.href;
                    if (navigator.share) {
                      void navigator.share({ title: item.name, url }).catch(() => undefined);
                    } else {
                      void navigator.clipboard?.writeText(url);
                      setShared(true);
                      setTimeout(() => setShared(false), 1500);
                    }
                  }}
                  className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]"
                >
                  {shared ? <Check size={14} aria-hidden="true" /> : <Share2 size={14} aria-hidden="true" />} {shared ? "Link copied" : "Share"}
                </button>
                {collection?.address ? (
                  <a href={basescanAddress(collection.address)} target="_blank" rel="noreferrer" className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]">
                    Contract <ExternalLink size={14} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </div>

            {notice ? (
              <p role="status" className="mt-3 break-all border border-line px-3 py-2 text-[11.5px] leading-5 text-body">
                {notice}
                {transactionHash ? <a className="link-underline ml-1.5 inline-flex items-center gap-1 text-paper" href={"https://basescan.org/tx/" + transactionHash} target="_blank" rel="noreferrer">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}
              </p>
            ) : null}
          </div>

          {item.listingId !== null && item.seller && item.priceWei && account && item.seller.toLowerCase() === account.toLowerCase() ? (
            <ListingManager key={item.id + ":" + item.listingId} listingId={item.listingId} seller={item.seller} priceWei={item.priceWei} marketplaceAddress={item.listingMarketplace || ""} />
          ) : null}

          {collection?.address ? <OfferPanel collection={collection.address} tokenId={item.tokenId} /> : null}

              {collection?.priceHistory && collection.priceHistory.length > 1 ? (
                    <div className="mt-4 rounded-2xl border border-line bg-surface p-4">
                      <div className="flex items-center justify-between gap-3">
                        <p className="flex items-center gap-1.5 text-[11px] text-faint"><ChartLine size={14} aria-hidden="true" />Price history · 30d</p>
                    <PriceSpark points={collection.priceHistory} width={140} height={36} />
                  </div>
                </div>
              ) : null}

                  <dl className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-[12px]">
            {[
              { label: "Contract", value: collection?.address ?? "—", icon: ScrollText },
              { label: "Token ID", value: String(item.tokenId), icon: Hash },
              { label: "Chain", value: "Base (8453)", icon: Landmark },
              { label: "Standard", value: "ERC-721", icon: Layers },
              { label: "Collection floor", value: collection?.floorEth != null ? ethLabel(collection.floorEth) : "—", icon: Tag },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <dt className="flex items-center gap-1.5 text-faint"><Icon size={14} aria-hidden="true" />{label}</dt>
                <dd className={"num truncate text-paper " + (label === "Contract" ? "font-mono text-[11px]" : "")}>{value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-4 flex items-center justify-between text-[11.5px] text-faint">
            <span className="inline-flex items-center gap-1.5"><Layers size={14} aria-hidden="true" />Collection</span>
            {collection?.address ? (
              <Link href={"/collections/" + collection.address + "/"} className="flex items-center gap-1 text-paper hover:underline">Open <ArrowUpRight size={14} aria-hidden="true" /></Link>
            ) : (
              <span>{collection?.name ?? item.collectionName}</span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
