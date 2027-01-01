"use client";

/**
 * One collection, marketplace-style: banner with overlapping avatar,
 * creator line, social links from published metadata, a stats bar, and
 * Items / Activity / Offers tabs over live Base data. Registered and
 * not-yet-registered (imported) user collections get the same page;
 * registry standing is stated, never implied.
 *
 * Every number is read from chain: registry + token contract for supply,
 * catalog listings for floor/listed, ownerOf scan for holders, indexed
 * marketplace events for recent sales/volume, the onchain offer book for
 * offers. Unavailable values render as —, never estimates.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  ArrowUpDown,
  Ban,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Grid2X2,
  HandCoins,
  AtSign,
  Landmark,
  LayoutGrid,
  Loader2,
  Search,
  SearchX,
  Send,
  Settings2,
  Share2,
  ShoppingBag,
  Smartphone,
  Sparkles,
  TriangleAlert,
  User,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { CategoryIcon, EmptyState, STAT_ICONS, VerifiedBadge } from "@/components/ui/market-icons";
import { DiscordIcon, XIcon } from "@/components/ui/brand-icons";
import {
  basescanAddress,
  readCollectionDetail,
  readMarketFee,
  shortAddress,
  type ChainCollectionDetail,
} from "@/lib/onchain";
import { isAddress, loadChainConfig } from "@/lib/chain-config";
import { formatPaymentAmount } from "@/lib/contracts";
import { excludeWashSales, OFFERS_DISABLED_MESSAGE, WASH_EXCLUSION_NOTE } from "@/lib/market/display-core";
import { duplicateNameKeys } from "@/lib/search-core";
import { readCollectionMetadata, readContractURI, type CollectionMetadata } from "@/lib/collection-metadata";
import { useCatalog } from "@/lib/market/use-catalog";
import { compact, formatEth, listedPercentLabel, timeAgo } from "@/lib/market/format";
import { activityStatsByCollection, listedPercent, traitFacetsFor, CATALOG_SCAN_NOTE } from "@/lib/market/collection-stats";
import { OFFER_SCAN_NOTE } from "@/lib/market/collection-chain";
import { metadataMutabilityWarning, safeMetadataHref } from "@/lib/market/uri";
import { GatewayImg } from "@/components/ui/gateway-img";
import {
  readCollectionItems,
  readCollectionOffersTyped,
  readCollectionOwners,
  type CollectionItemsResult,
  type OwnersResult,
} from "@/lib/market/collection-chain";
import { readMarketActivity } from "@/lib/market/activity";
import { useLifetimeIndex } from "@/lib/market/indexer";
import { bestOffersByCurrency, loadOffers, sortOffersForDisplay } from "@/lib/market/offers";
import type { ActivityEvent, MarketItem, Offer } from "@/lib/market/types";
import { ItemGrid } from "@/components/market/item-card";
import { WatchButton } from "@/components/market/watch-button";
import { collectionWatchId } from "@/lib/watchlist";
import { SITE_ORIGIN } from "@/lib/seo";
import { ActivityTable } from "@/components/market/activity-table";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { EthIcon } from "@/components/ui/eth-icon";
import { cn } from "@/lib/cn";
import { scanCountLabel } from "@/lib/market/structure-core";
import { useWallet } from "@/components/account/wallet-provider";

type Tab = "items" | "activity" | "offers";
type ItemSort = "price-asc" | "price-desc" | "token-asc" | "rarity";
type StatusFilter = "all" | "buy-now";

const SORTS: { key: ItemSort; label: string }[] = [
  { key: "price-asc", label: "Price: low to high" },
  { key: "price-desc", label: "Price: high to low" },
  { key: "token-asc", label: "Token ID" },
  { key: "rarity", label: "Rarity" },
];

function Stat({ label, icon: Icon, children, hint }: { label: string; icon: LucideIcon; children: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 bg-surface px-4 py-3.5 sm:px-5">
      <dt className="flex items-center gap-1.5 truncate text-[11px] text-faint">
        <Icon size={12} aria-hidden="true" className="shrink-0" />
        {label}
      </dt>
      <dd className="num mt-1 flex items-center gap-1.5 truncate text-[16px] font-semibold text-paper sm:text-[16px]">
        {children}
      </dd>
      {hint ? <p className="mt-0.5 truncate text-[11px] text-faint">{hint}</p> : null}
    </div>
  );
}

export function CollectionDetail({ address: rawAddress }: { address: string }) {
  const address = rawAddress.trim();
  const invalid = Boolean(address) && !isAddress(address);
  const key = address.toLowerCase();
  const { catalog, loading: catalogLoading, error: catalogError, stale: catalogStale, catalogAgeSeconds } = useCatalog();
  const { account } = useWallet();
  // Marketplace fee read live from the contract (currently 2.5%, capped
  // at 5%): disclosed on every collection page, never hard-coded.
  const [marketFee, setMarketFee] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void readMarketFee().then((fee) => { if (live) setMarketFee(fee); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const [detail, setDetail] = useState<{ loading: boolean; data: ChainCollectionDetail | null; error: string | null }>({
    loading: Boolean(address) && !invalid,
    data: null,
    error: null,
  });
  const [meta, setMeta] = useState<CollectionMetadata | null>(null);
  const [metaWarning, setMetaWarning] = useState<string | null>(null);
  const [owners, setOwners] = useState<OwnersResult | null>(null);
  const [itemsResult, setItemsResult] = useState<CollectionItemsResult | null>(null);
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [activityError, setActivityError] = useState("");
  const [chainOffers, setChainOffers] = useState<Offer[] | null | undefined>(undefined);
  const [offersError, setOffersError] = useState("");
  const [offersNonce, setOffersNonce] = useState(0);
  const [itemWindow, setItemWindow] = useState(36);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);

  const [offersEnabled, setOffersEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void loadChainConfig().then((config) => { if (live) setOffersEnabled(config.marketplaceOffersEnabled === true); }).catch(() => { if (live) setOffersEnabled(false); });
    return () => { live = false; };
  }, []);

  const [tab, setTab] = useState<Tab>("items");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<ItemSort>("price-asc");
  const [traitFilter, setTraitFilter] = useState<Record<string, string[]>>({});

  // Navigating to another collection clears every per-collection state
  // (metadata included) during render, so the previous collection's
  // banner, stats, items and offers never paint under the new address.
  const [renderedKey, setRenderedKey] = useState(key);
  if (renderedKey !== key) {
    setRenderedKey(key);
    setDetail({ loading: Boolean(address) && !invalid, data: null, error: null });
    setMeta(null);
    setMetaWarning(null);
    setOwners(null);
    setItemsResult(null);
    setEvents(null);
    setActivityError("");
    setChainOffers(undefined);
    setOffersError("");
    setItemWindow(36);
    setCopied(false);
    setShared(false);
    setTab("items");
    setQuery("");
    setStatus("all");
    setSort("price-asc");
    setTraitFilter({});
  }

  const summary = useMemo(
    () => catalog?.collections.find((row) => row.key === key) ?? null,
    [catalog, key]
  );
  const listedItems = useMemo(
    () => (catalog?.items ?? []).filter((item) => item.collectionKey === key),
    [catalog, key]
  );

  useEffect(() => {
    if (!address || invalid) return;
    let live = true;
    readCollectionDetail(address).then((result) => {
      if (live) setDetail({ loading: false, data: result.data, error: result.error });
    });
    return () => {
      live = false;
    };
  }, [address, invalid]);

  const data = detail.data;
  const name = meta?.name || data?.name || summary?.name || "Untitled";
  const category = (data?.category || summary?.category || "Collection").split(" · ")[0];

  useEffect(() => {
    if (!data) return;
    let live = true;
    // Prefer the contract's own contractURI (what BaseScan/OpenSea/wallets
    // read); when that document is empty/unreachable, fall back to the
    // registry metadataURI instead of blanking the collection.
    void (async () => {
      const contractUri = await readContractURI(data.address);
      if (!live) return;
      setMetaWarning(metadataMutabilityWarning(contractUri || data.metadataURI));
      if (!contractUri && !data.metadataURI) return;
      const result = await readCollectionMetadata(contractUri, data.metadataURI);
      if (live) setMeta(result);
    })();
    return () => {
      live = false;
    };
  }, [data]);

  useEffect(() => {
    if (!data) return;
    let live = true;
    readCollectionOwners(data.address, data.minted)
      .then((result) => {
        if (live) setOwners(result);
      })
      .catch(() => {
        if (live) setOwners({ owners: null, scanned: 0, partial: true, status: "rpc-error", rpcFailures: 0 });
      });
    return () => {
      live = false;
    };
  }, [data]);

  // Enumerate the full minted set once both registry detail and catalog
  // listings are in, so listed tokens keep their prices in the grid.
  const catalogReady = catalog !== null;
  useEffect(() => {
    if (!data || !catalogReady) return;
    let live = true;
    readCollectionItems(data.address, name, category, data.minted, listedItems)
      .then((result) => {
        if (live) setItemsResult(result);
      })
      .catch(() => {
        if (live) setItemsResult({ items: listedItems, partial: true, enumerated: false, status: "rpc-error", rpcFailures: 0 });
      });
    return () => {
      live = false;
    };
    // listedItems/name/category settle with the catalog; re-running on every
    // identity change would re-scan the chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, catalogReady]);

  useEffect(() => {
    if (!address || invalid) return;
    let live = true;
    readMarketActivity()
      .then((page) => {
        if (!live) return;
        setEvents(page.events.filter((event) => event.itemId.startsWith(key + ":")));
        setActivityError("");
      })
      .catch((cause: unknown) => {
        if (!live) return;
        setEvents([]);
        setActivityError(cause instanceof Error ? cause.message : "Recent onchain activity is unavailable.");
      });
    return () => {
      live = false;
    };
  }, [address, invalid, key]);

  const items: MarketItem[] = itemsResult?.items ?? listedItems;
  const tokenIdsKey = items.map((item) => item.tokenId).join(",");
  useEffect(() => {
    if (!data || !itemsResult) return;
    let live = true;
    readCollectionOffersTyped(data.address, name, tokenIdsKey ? tokenIdsKey.split(",").map(Number) : [])
      .then((result) => {
        if (!live) return;
        // Disabled stays null (gated, not empty); rpc-error keeps the
        // error banner with no claimed book; partial shows its offers
        // labelled partial instead of silently dropping unread items.
        setChainOffers(result.offers);
        setOffersError(result.error ?? "");
      })
      .catch((cause: unknown) => {
        if (live) { setChainOffers([]); setOffersError(cause instanceof Error ? cause.message : "Onchain offers could not be read."); }
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, itemsResult, offersNonce]);

  const localOffers = useMemo<Offer[]>(() => {
    if (typeof window === "undefined") return [];
    return loadOffers(window.localStorage)
      .filter((offer) => offer.collectionKey === key)
      .map((offer) => ({
        id: offer.id,
        itemId: offer.itemId,
        collectionKey: offer.collectionKey,
        collectionName: offer.collectionName,
        tokenId: offer.tokenId,
        priceEth: offer.priceEth,
        from: offer.from,
        at: offer.at,
        expiresAt: offer.expiresAt,
        source: "local" as const,
      }));
  }, [key]);

  const offers = useMemo(
    // Offers config-disabled: no offer rows (browser-local records are not
    // bids) and no best-offer stat anywhere on this page.
    () => (offersEnabled === false ? [] : sortOffersForDisplay([...(chainOffers ?? []), ...localOffers])),
    [chainOffers, localOffers, offersEnabled]
  );
  // Offers are per-token (or collection-wide for local records) and per
  // currency: ETH and USDC bids cannot be ranked against each other, and
  // a bid on one token is not a collection-wide floor. The stat names
  // the token and currency it actually shows.
  const bestByCurrency = bestOffersByCurrency(offers);
  const bestOfferRow = offersEnabled === false ? null : bestByCurrency.eth ?? bestByCurrency.usdc ?? bestByCurrency.other;
  const bestOffer = bestOfferRow ? bestOfferRow.priceEth : offersEnabled === false ? null : summary?.topOfferEth ?? null;
  const bestOfferSource = bestOfferRow
    ? [
        bestOfferRow.tokenId !== null ? "on #" + bestOfferRow.tokenId : "any item",
        bestOfferRow.source === "local" ? "this browser only, not onchain" : "onchain",
        bestByCurrency.eth && bestByCurrency.usdc ? "USDC offers also open" : null,
      ].filter(Boolean).join(" · ")
    : null;

  const saleStats = useMemo(
    () => (events ? activityStatsByCollection(excludeWashSales(events)).get(key) ?? null : null),
    [events, key]
  );
  const lifetime = useLifetimeIndex();
  // Recomputed from the indexed events with self-sales excluded, rather
  // than the shared aggregate, so wash volume never ranks here.
  const lifetimeStats = useMemo(() => {
    const sales = excludeWashSales(lifetime.cache.events).filter(
      (event) => event.kind === "sale" && event.itemId.toLowerCase().startsWith(key + ":")
    );
    if (!sales.length) return null;
    return {
      sales: sales.length,
      volumeEth: sales.reduce((sum, event) => sum + (event.priceEth !== null && Number.isFinite(event.priceEth) ? event.priceEth : 0), 0),
    };
  }, [lifetime.cache.events, key]);

  const facets = useMemo(() => traitFacetsFor(items), [items]);
  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (status === "buy-now" && item.priceEth === null && !(item.listingId !== null && item.priceAmount)) return false;
      if (q && !item.name.toLowerCase().includes(q) && String(item.tokenId) !== q.replace(/^#/, "")) return false;
      for (const [type, values] of Object.entries(traitFilter)) {
        if (!values.length) continue;
        if (!item.traits.some((trait) => trait.type === type && values.includes(trait.value))) return false;
      }
      return true;
    });
    const price = (item: MarketItem, fallback: number) => item.priceEth ?? fallback;
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case "price-desc": return price(b, -Infinity) - price(a, -Infinity) || a.tokenId - b.tokenId;
        case "token-asc": return a.tokenId - b.tokenId;
        case "rarity": return (a.rarityRank ?? Infinity) - (b.rarityRank ?? Infinity) || a.tokenId - b.tokenId;
        default: return price(a, Infinity) - price(b, Infinity) || a.tokenId - b.tokenId;
      }
    });
  }, [items, query, status, sort, traitFilter]);

  if (invalid) {
    return (
      <main className="wrap py-16">
        <p role="alert" className="flex items-center gap-2 text-sm leading-6 text-gold"><TriangleAlert size={16} aria-hidden="true" />That is not a valid contract address.</p><Link href="/collections" className="link-underline mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-paper"><ArrowLeft size={14} aria-hidden="true" /> Back to collections</Link>
      </main>
    );
  }

  if (detail.loading) {
    // Dimension-matched skeleton (banner, header, item grid) so the
    // loaded collection replaces it without layout shift.
    return (
      <main className="pb-28 lg:pb-16" aria-busy="true">
        <p className="sr-only" role="status">Reading this collection from Base…</p>
        <div className="h-[180px] animate-pulse border-b border-line bg-surface-2 sm:h-[228px]" aria-hidden="true" />
        <div className="wrap" aria-hidden="true">
          <div className="mt-6 h-9 w-[min(420px,80%)] animate-pulse rounded-full bg-surface-2" />
          <div className="mt-3 h-4 w-[min(560px,90%)] animate-pulse rounded-full bg-surface-2" />
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <div key={i} className="aspect-square animate-pulse rounded-2xl border border-line bg-surface-2" />
            ))}
          </div>
        </div>
      </main>
    );
  }

  if (detail.error) {
    return (
      <main className="wrap py-16">
        <p role="alert" className="flex items-center gap-2 text-sm leading-6 text-gold"><TriangleAlert size={16} aria-hidden="true" className="shrink-0" />{detail.error}</p><div className="mt-4 flex flex-wrap gap-3"><button type="button" onClick={() => window.location.reload()} className="btn-secondary px-4 text-[12.5px]">Retry</button><Link href="/collections" className="link-underline inline-flex min-h-11 items-center gap-1.5 text-sm text-paper"><ArrowLeft size={14} aria-hidden="true" /> Back to collections</Link></div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="wrap py-16">
        <EmptyState icon={SearchX} className="items-start text-left">
        <p className="eyebrow mt-4">Not found</p>
        <h1 className="mt-4 text-3xl font-semibold">No collection at this address.</h1>
        <p className="mt-3 max-w-[480px] text-sm leading-6 text-body">
          No readable ERC-721 collection contract answers at that address on Base, so there is
          no collection page to show. Check the contract address — a registered or imported
          collection page lives at its contract address.
        </p>
        <Link href="/collections" className="link-underline mt-6 inline-flex items-center gap-1.5 text-sm text-paper">
          <ArrowLeft size={14} aria-hidden="true" /> Back to collections
        </Link>
        </EmptyState>
      </main>
    );
  }

  const cover = meta?.coverImage ?? listedItems.find((item) => item.image)?.image ?? null;
  const banner = meta?.bannerImage ?? null;
  const floor = summary?.floorEth ?? null;
  const listedCount = summary?.listedCount ?? listedItems.length;
  const listedPct = listedPercent(listedCount, data.minted);
  const socials = [
    meta?.website ? { label: "Website", href: meta.website, Icon: Globe } : null,
    meta?.twitter ? { label: "X (Twitter)", href: meta.twitter, Icon: XIcon } : null,
    meta?.discord ? { label: "Discord", href: meta.discord, Icon: DiscordIcon } : null,
    meta?.instagram ? { label: "Instagram", href: meta.instagram, Icon: AtSign } : null,
    meta?.telegram ? { label: "Telegram", href: meta.telegram, Icon: Send } : null,
  ].filter((row): row is NonNullable<typeof row> => row !== null && row.href.startsWith("https://"));
  const registered = data.registered;
  const isController = Boolean(account && (
    account.toLowerCase() === data.artist.toLowerCase() ||
    (data.contractOwner !== null && account.toLowerCase() === data.contractOwner.toLowerCase())
  ));

  const toggleTrait = (type: string, value: string) => {
    setTraitFilter((current) => {
      const values = current[type] ?? [];
      const next = values.includes(value) ? values.filter((row) => row !== value) : [...values, value];
      return { ...current, [type]: next };
    });
  };

  const recentSales = excludeWashSales(events ?? []).filter((event) => event.kind === "sale").slice(0, 8);
  const cheapestListed = listedItems
    .filter((item) => item.priceWei !== null)
    .sort((a, b) => (BigInt(a.priceWei as string) < BigInt(b.priceWei as string) ? -1 : BigInt(a.priceWei as string) > BigInt(b.priceWei as string) ? 1 : 0))[0] ?? null;
  const duplicateName = catalog ? duplicateNameKeys(catalog.collections).has(key) : false;
  const supplyRemains = data.maxSupply === null || data.minted === null || data.minted < data.maxSupply;

  return (
    <main className="pb-28 lg:pb-16">
      {/* Banner */}
      <div className="relative h-[180px] overflow-hidden border-b border-line bg-surface-2 sm:h-[228px]">
        {banner ? (
          <GatewayImg src={banner} alt="" loading="eager" fetchPriority="high" className="h-full w-full object-cover" />
        ) : cover ? (
          <GatewayImg src={cover} alt="" aria-hidden="true" className="h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
        ) : (
          <ArtworkUnavailable label={name} />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 to-transparent" aria-hidden="true" />
      </div>

      <div className="wrap">
        {data.probeError ? (
          <p role="alert" className="mt-4 flex items-start gap-2 border border-line bg-surface px-4 py-3 text-[12.5px] leading-6 text-gold">
            <TriangleAlert size={14} aria-hidden="true" className="mt-1 shrink-0" />
            <span>{data.probeError}</span>
          </p>
        ) : null}
        {/* Avatar overlapping the banner, OpenSea-style */}
        <div className="-mt-12 flex flex-wrap items-end justify-between gap-4 sm:-mt-16">
          <div className="relative z-10 size-24 shrink-0 overflow-hidden rounded-2xl border-4 border-ink bg-surface shadow-lg sm:size-32">
            {cover ? (
              <GatewayImg src={cover} alt={name} loading="eager" className="size-full object-cover" />
            ) : (
              <ArtworkUnavailable label={name} />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pb-1">
            {socials.map(({ label, href, Icon }) => (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noreferrer"
                aria-label={label}
                title={label}
                className="focus-ring grid size-11 place-items-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper"
              >
                <Icon size={16} aria-hidden="true" />
              </a>
            ))}
            <button
              type="button"
              aria-label="Share this collection"
              title="Share this collection"
              onClick={() => {
                const url = window.location.href;
                if (navigator.share) {
                  void navigator.share({ title: name, url }).catch(() => undefined);
                } else if (navigator.clipboard) {
                  void navigator.clipboard.writeText(url).then(() => {
                    setShared(true);
                    window.setTimeout(() => setShared(false), 1600);
                  }).catch(() => undefined);
                }
              }}
              className="focus-ring grid size-11 place-items-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper"
            >
              {shared ? <Check size={16} aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
            </button>
            <WatchButton id={collectionWatchId(data.address)} name={name + " collection"} variant="inline" />
            <a
              href={"https://twitter.com/intent/tweet?text=" + encodeURIComponent(name + " on PLUCO — collect art on Base") + "&url=" + encodeURIComponent(SITE_ORIGIN + "/collections/" + data.address + "/")}
              target="_blank"
              rel="noreferrer"
              aria-label="Share this collection on X"
              title="Share on X"
              className="focus-ring grid size-11 place-items-center rounded-full border border-line bg-surface text-body transition hover:border-line-strong hover:text-paper"
            >
              <XIcon size={16} aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(data.address).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                }).catch(() => undefined);
              }}
              className="focus-ring inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 font-mono text-[12px] text-body transition hover:border-line-strong hover:text-paper"
              aria-label="Copy contract address"
            >
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {shortAddress(data.address)}
            </button>
            <a
              href={basescanAddress(data.address)}
              target="_blank"
              rel="noreferrer"
              className="focus-ring inline-flex h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-4 text-[12.5px] font-medium text-body transition hover:border-line-strong hover:text-paper"
            >
              BaseScan <ExternalLink size={14} aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.28em] text-faint">
            <CategoryIcon category={category} size={14} />
            {category}{data.symbol ? " · " + data.symbol : ""}
          </p>
          <h1 className="mt-1.5 flex flex-wrap items-center gap-2 text-[28px] font-semibold leading-tight tracking-[-0.02em] sm:text-[35px]">
            {name}
            {data.active ? (
              <VerifiedBadge size={18} label="Active in the PLUCO registry — registration is not identity or authenticity verification" className="text-accent-2" />
            ) : null}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13.5px] text-body">
            <User size={14} aria-hidden="true" className="text-faint" />
            {registered === true && data.artist ? (
              <>
                Registered by{" "}
                <Link href={"/profile/view/?address=" + data.artist} className="inline-flex min-h-11 items-center font-mono text-[13px] text-paper hover:underline">
                  {shortAddress(data.artist)}
                </Link>
                <span aria-hidden="true">·</span>
              </>
            ) : data.contractOwner ? (
              <>
                Contract owner{" "}
                <Link href={"/profile/view/?address=" + data.contractOwner} className="inline-flex min-h-11 items-center font-mono text-[13px] text-paper hover:underline">
                  {shortAddress(data.contractOwner)}
                </Link>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            {registered === true && data.active ? (
              <span className="inline-flex items-center gap-1"><VerifiedBadge size={14} label="Active in the registry — not identity-verified" />Active in the registry</span>
            ) : registered === true ? (
              <span className="inline-flex items-center gap-1"><Ban size={14} aria-hidden="true" />Delisted in the registry (hidden from discovery; listings cannot settle)</span>
            ) : registered === false ? (
              <span className="inline-flex items-center gap-1"><Ban size={14} aria-hidden="true" />Not registered on PLUCO yet — register it in Creator Studio to list and sell here</span>
            ) : (
              <span className="inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" />Registry status could not be read — shown from the contract itself</span>
            )}
            {registered === true && data.registeredAt > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1"><Clock size={14} aria-hidden="true" className="text-faint" />Registered <span title={new Date(data.registeredAt * 1000).toLocaleString()}>{new Date(data.registeredAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</span></span>
              </>
            ) : null}
          </p>
          {isController || registered === false ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {isController ? (
                <Link href="/studio" className="btn-secondary text-[12px]"><Settings2 size={14} aria-hidden="true" />Manage in Creator Studio</Link>
              ) : null}
              {registered === false ? (
                <Link href="/studio#import" className="btn text-[12px]">Register this collection</Link>
              ) : null}
            </div>
          ) : null}
          {meta?.description ? (
            <p className="mt-3 max-w-[720px] text-[14px] leading-6 text-body">{meta.description}</p>
          ) : null}
          <p className="mt-3 max-w-[720px] text-[12px] leading-5 text-faint">
            {registered === true
              ? "Registry listing confirms only that this contract was registered by the address above — for a contract with no owner, anyone can register it."
              : "This page is read from the contract itself. Registration has not happened (or could not be confirmed), so PLUCO has not checked who controls this collection."}{" "}
            Artist identity, ownership, artwork authenticity and provenance have not been
            independently verified; there is no verification badge for that. Check the contract
            address before buying.{" "}
            <Link href="/verification" className="text-paper underline underline-offset-4">What PLUCO can and cannot verify</Link>
          </p>
          {metaWarning ? (
            <p role="alert" className="mt-3 flex max-w-[720px] items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-gold">
              <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{metaWarning}</span>
            </p>
          ) : null}
          {duplicateName ? (
            <p role="alert" className="mt-3 flex max-w-[720px] items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-gold">
              <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>Another collection in the catalog uses this same name at a different contract — names are not unique and copying a name is not proof of anything. This page is contract <span className="font-mono">{shortAddress(data.address)}</span>{data.artist ? <>, registered by <span className="font-mono">{shortAddress(data.artist)}</span></> : null} — verify the full contract address before buying.</span>
            </p>
          ) : null}
        </div>

        {/* Stats bar */}
        <dl className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-4 xl:grid-cols-7">
          <Stat label="Items" icon={STAT_ICONS.items} hint={data.maxSupply ? "of " + compact(data.maxSupply) + " max" : undefined}>
            {data.minted === null ? "—" : compact(data.minted)}
          </Stat>
          <Stat label="Owners" icon={STAT_ICONS.owners} hint={owners?.partial ? "partial scan" : undefined}>
            {owners === null ? "…" : owners.owners === null ? "—" : compact(owners.owners)}
          </Stat>
          <Stat label="Floor price" icon={STAT_ICONS.floor} hint={registered === false ? "register to list on PLUCO" : catalogLoading && !catalog ? "reading catalog…" : catalogError && !summary ? "catalog unavailable" : "in catalog scan"}>
            {floor === null ? "—" : <><EthIcon size={12} className="text-accent-2" />{formatEth(floor)} ETH</>}
          </Stat>
          <Stat label="Listed" icon={STAT_ICONS.listed} hint={catalogLoading && !catalog ? "reading catalog…" : catalogError && !summary ? "unknown — catalog unavailable" : listedPct === null ? "in catalog scan" : listedPercentLabel(listedPct) + " of items · scan"}>
            {catalogLoading && !catalog ? "…" : catalogError && !summary ? "—" : scanCountLabel(listedCount, catalog?.listingsScanBoundHit)}
          </Stat>
          {offersEnabled === false ? null : (
            <Stat label="Best offer" icon={STAT_ICONS.bestOffer} hint={bestOfferSource ?? undefined}>
              {bestOffer !== null
                ? <><EthIcon size={12} className="text-accent-2" />{formatEth(bestOffer)} ETH</>
                : bestOfferRow?.amount
                  ? formatPaymentAmount(BigInt(bestOfferRow.amount), bestOfferRow.paymentToken)
                  : "—"}
            </Stat>
          )}
          <Stat
            label="Recent volume"
            icon={STAT_ICONS.volume}
            hint={activityError ? "unknown — activity unavailable" : saleStats ? compact(saleStats.sales) + " sales in window" : events ? "0 sales in window" : "indexed window"}
          >
            {activityError ? "—" : saleStats === null ? (events ? <><EthIcon size={12} className="text-accent-2" />0 ETH</> : "—") : <><EthIcon size={12} className="text-accent-2" />{formatEth(saleStats.volumeEth)} ETH</>}
          </Stat>
          <Stat
            label={lifetime.complete ? "Lifetime volume" : "Volume found so far"}
            icon={STAT_ICONS.volume}
            hint={lifetimeStats ? compact(lifetimeStats.sales) + (lifetime.complete ? " lifetime sales" : ` sales found through block ${lifetime.cache.scannedTo.toLocaleString()}`) : lifetime.complete ? "no sales since deployment" : "history still scanning"}
          >
            {lifetimeStats === null ? (lifetime.complete ? <><EthIcon size={12} className="text-accent-2" />0 ETH</> : "—") : <><EthIcon size={12} className="text-accent-2" />{formatEth(lifetimeStats.volumeEth)} ETH</>}
          </Stat>
        </dl>

        <p className="mt-3 text-[11px] leading-5 text-faint">
          {CATALOG_SCAN_NOTE}
          {catalogLoading && !catalog ? " Catalog is still loading, so floor and listed counts are not final yet." : ""}
          {catalogError ? " Catalog read issue: " + catalogError : ""}
          {catalogStale && catalogAgeSeconds !== null ? " Catalog data was read " + Math.max(1, catalogAgeSeconds ?? 1) + "s ago and is revalidating." : ""}
          {catalog?.listingsScanBoundHit ? " The listing scan hit its safety bound, so older active listings may be missing from floor and listed counts." : ""}
          {" "}{WASH_EXCLUSION_NOTE}
        </p>
        {recentSales.length ? (
          <section aria-label="Recently sold" className="mt-5">
            <h2 className="text-[13px] font-medium text-paper">Recently sold</h2>
            <ul className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {recentSales.map((event) => (
                <li key={event.id} className="shrink-0">
                  <Link
                    href={"/items/" + encodeURIComponent(event.itemId) + "/"}
                    className="focus-ring flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[12.5px] text-body transition hover:border-line-strong hover:text-paper"
                  >
                    <span className="num">#{event.tokenId}</span>
                    <span className="num font-semibold text-paper">{event.priceEth !== null ? formatEth(event.priceEth) + " ETH" : "—"}</span>
                    <span className="text-faint">{timeAgo(event.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1.5 text-[12.5px] text-mute">
          <span className="inline-flex items-center gap-1.5"><STAT_ICONS.mint size={14} aria-hidden="true" className="text-faint" />Mint price <span className="num text-paper">{data.mintPriceEth ? data.mintPriceEth + " ETH" : "—"}</span></span>
          <span className="inline-flex items-center gap-1.5"><ShoppingBag size={14} aria-hidden="true" className="text-faint" />Sale <span className="text-paper">{data.saleOpen === null ? "—" : data.saleOpen ? "Open" : "Closed"}</span></span>
          <span className="inline-flex items-center gap-1.5"><STAT_ICONS.royalty size={14} aria-hidden="true" className="text-faint" />Royalty <span className="num text-paper">{data.royaltyPercent === null ? "—" : data.royaltyPercent + "%"}</span></span>
          <span className="inline-flex items-center gap-1.5"><STAT_ICONS.volume size={14} aria-hidden="true" className="text-faint" />Marketplace fee <span className="num text-paper">{marketFee === null ? "—" : marketFee + "%"}</span><span className="text-faint">read live, capped at 5% in the contract; deducted from the seller&apos;s proceeds on PLUCO sales</span></span>
          {saleStats && (saleStats.lastSaleAmount || saleStats.lastSaleEth != null) ? (
            <span className="inline-flex items-center gap-1.5">
              <STAT_ICONS.sales size={14} aria-hidden="true" className="text-faint" />
              Last sale <span className="num text-paper">{saleStats.lastSaleAmount
                ? formatPaymentAmount(BigInt(saleStats.lastSaleAmount), saleStats.lastSalePaymentToken)
                : formatEth(saleStats.lastSaleEth as number) + " ETH"}</span>
              {saleStats.lastSaleAt ? <span className="text-faint"> · {timeAgo(saleStats.lastSaleAt)}</span> : null}
            </span>
          ) : null}
          {safeMetadataHref(data.metadataURI) ? (
            <a
              href={safeMetadataHref(data.metadataURI)}
              target="_blank"
              rel="noreferrer"
              className="link-underline inline-flex min-h-11 items-center gap-1 text-paper"
            >
              Collection metadata <ExternalLink size={14} aria-hidden="true" />
            </a>
          ) : null}
        </div>

        {data.saleOpen === true && supplyRemains ? (
          <div className="mt-5 flex flex-wrap items-center gap-3 border border-line bg-surface px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-medium text-paper">Sale open{data.mintPriceEth ? <> · mint price <span className="num">{data.mintPriceEth} ETH</span></> : null}{data.maxSupply !== null && data.minted !== null ? <> · <span className="num">{compact(data.maxSupply - data.minted)}</span> of <span className="num">{compact(data.maxSupply)}</span> remaining</> : null}</p>
              <p className="mt-0.5 text-[12px] leading-5 text-mute">Minting happens on the mint surface, where you add your own artwork and metadata for the new piece and pay the mint price plus Base gas. It is not a pre-made edition drop.</p>
            </div>
            <Link href={"/mint?collection=" + data.address} className="btn inline-flex min-h-11 items-center gap-1.5 px-5 text-[12.5px]">
              <Sparkles size={14} aria-hidden="true" /> Mint on this collection
            </Link>
          </div>
        ) : data.saleOpen === true && !supplyRemains ? (
          <p className="mt-5 flex items-start gap-2 border border-line bg-surface px-4 py-3.5 text-[12.5px] leading-5 text-mute">
            <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>The sale is open onchain but the full supply has been minted, so there is nothing left to mint. Listed pieces below are the way in.</span>
          </p>
        ) : null}

        {/* Tabs */}
        {/* Toggle-button view switcher (aria-pressed), consistent with
            wallet/profile; not a tablist, so no tabpanel wiring owed. */}
        <div className="mt-8 flex gap-1 border-b border-line" role="group" aria-label="Collection sections">
          {([
            ["items", "Items", itemsResult ? scanCountLabel(items.length, itemsResult.partial) : null, Grid2X2],
            ["activity", "Activity", activityError && !events?.length ? null : events ? scanCountLabel(events.length, true) : null, Activity],
            ["offers", "Offers", offersEnabled === false || (offersError && !offers.length) ? null : chainOffers === undefined ? null : scanCountLabel(offers.length, chainOffers !== null), HandCoins],
          ] as const).map(([value, label, count, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "focus-ring -mb-px inline-flex min-h-11 items-center gap-1.5 border-b-2 px-4 py-2.5 text-[13.5px] font-medium transition",
                tab === value ? "border-paper text-paper" : "border-transparent text-mute hover:text-paper"
              )}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
              {count !== null ? <span className="num ml-1.5 text-[12px] text-faint" title={count.endsWith("+") ? "Count from a capped scan — the full total may be higher" : undefined}>{count}</span> : null}
            </button>
          ))}
        </div>

        {tab === "items" ? (
          <section aria-label="Collection items" className="mt-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <label className="relative flex-1">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by name or token ID"
                  aria-label="Search items in this collection"
                  className="h-11 w-full rounded-full border border-line bg-surface pl-11 pr-4 text-[13.5px] text-paper outline-none placeholder:text-mute focus:border-line-strong"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-full border border-line bg-surface p-1" role="group" aria-label="Listing status">
                  {([
                    ["all", "All", LayoutGrid],
                    ["buy-now", "Buy now", ShoppingBag],
                  ] as const).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={status === value}
                      onClick={() => setStatus(value)}
                      className={cn(
                        "focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition",
                        status === value ? "bg-paper text-ink" : "text-mute hover:text-paper"
                      )}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-[12.5px] text-mute">
                  <ArrowUpDown size={14} aria-hidden="true" className="text-faint" />
                  Sort
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value as ItemSort)}
                    aria-label="Sort items"
                    className="h-11 rounded-full border border-line bg-surface px-4 text-[13px] text-paper outline-none focus:border-line-strong"
                  >
                    {SORTS.map((row) => (
                      <option key={row.key} value={row.key}>{row.label}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {facets.length ? (
              <div className="mt-4 space-y-2">
                {facets.map((facet) => (
                  <div key={facet.type} className="flex flex-wrap items-center gap-1.5">
                    <span title={facet.type} className="w-24 shrink-0 truncate text-[11px] uppercase tracking-[.12em] text-faint">{facet.type}</span>
                    {facet.values.map(({ value, count }) => {
                      const active = (traitFilter[facet.type] ?? []).includes(value);
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleTrait(facet.type, value)}
                          className={cn(
                            "focus-ring inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition",
                            active
                              ? "border-paper bg-paper text-ink"
                              : "border-line bg-surface text-body hover:border-line-strong hover:text-paper"
                          )}
                        >
                          {active ? <Check size={14} aria-hidden="true" /> : null}
                          <span title={value} className="min-w-0 truncate">{value}</span> <span className="num shrink-0 opacity-60">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : null}

            <p className="num mt-4 text-[12px] text-faint" role="status">
              {visibleItems.length} of {items.length} items
              {itemsResult?.partial ? " · partial scan of minted supply" : ""}
              {itemsResult && !itemsResult.enumerated ? " · listed items only (supply not reported)" : ""}
            </p>

            {!itemsResult ? (
              <div className="mt-4 flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-8 text-[13px] text-faint" role="status">
                <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading items from Base…
              </div>
            ) : visibleItems.length ? (
              <div className="mt-4">
                <ItemGrid items={visibleItems.slice(0, itemWindow)} />
                {visibleItems.length > itemWindow ? <div className="mt-6 flex justify-center"><button type="button" onClick={() => setItemWindow((v) => v + 36)} className="btn btn-secondary text-[12px]">Load {Math.min(36, visibleItems.length - itemWindow)} more of {visibleItems.length}</button></div> : null}
              </div>
            ) : (
              <EmptyState icon={items.length ? SearchX : STAT_ICONS.mint} className="mt-4 rounded-2xl border border-dashed border-line-strong p-10">
                <h2 className="mt-4 text-[16px]">{items.length ? "No items match." : itemsResult?.partial || (itemsResult && !itemsResult.enumerated) ? "No items found in this scan." : "Nothing minted yet."}</h2>
                <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-6 text-mute">
                  {items.length
                    ? "Try a different search, status or trait filter."
                    : itemsResult?.partial || (itemsResult && !itemsResult.enumerated) ? "The minted set could not be fully enumerated, so whether pieces exist is unknown from this scan." : "Items appear here automatically as they are minted on Base."}
                </p>
              </EmptyState>
            )}
          </section>
        ) : tab === "activity" ? (
          <section aria-label="Collection activity" className="mt-5">
            {activityError && events?.length ? <p role="alert" className="mb-3 flex items-center gap-2 text-[12.5px] text-mute"><TriangleAlert size={14} aria-hidden="true" />{activityError}</p> : null}
            {activityError && !events?.length ? (
              <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-5 py-6 text-[13px] leading-6 text-mute">
                <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0" />
                <span>Recent activity for this collection could not be read, so whether events exist is unknown — this is not an empty history. {activityError}</span>
              </p>
            ) : events === null ? (
              <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-8 text-[13px] text-faint" role="status">
                <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading marketplace activity…
              </div>
            ) : (
              <ActivityTable
                events={events}
                empty="No marketplace events for this collection in the recent indexed window."
              />
            )}
          </section>
        ) : (
          <section aria-label="Collection offers" className="mt-5">
            {offersEnabled === false ? (
              <p className="flex items-start gap-2 border border-line bg-surface px-4 py-3.5 text-[12.5px] leading-5 text-mute">
                <HandCoins size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{OFFERS_DISABLED_MESSAGE}</span>
              </p>
            ) : (<>
            <p className="mb-3 text-[11px] leading-5 text-faint">
              {chainOffers === null
                ? "Onchain offers are not enabled for this deployment; any offers below are browser-local records from this device only, not onchain bids. "
                : ""}
              {OFFER_SCAN_NOTE}
            </p>
            {offersError ? <p role="alert" className="mb-3 flex flex-wrap items-center gap-3 text-[12.5px] text-gold"><span className="min-w-0 flex-1">Onchain offers could not be read — this is not an empty offer book. {offersError}</span><button type="button" onClick={() => { setChainOffers(undefined); setOffersNonce((v) => v + 1); }} className="btn-secondary shrink-0 px-3 text-[12px]">Retry</button></p> : null}
            {chainOffers === undefined ? (
              <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-8 text-[13px] text-faint" role="status">
                <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Reading the offer book…
              </div>
            ) : offersError && !offers.length ? (
              <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-5 py-6 text-[13px] leading-6 text-mute">
                <TriangleAlert size={16} aria-hidden="true" className="mt-1 shrink-0" />
                <span>The offer book could not be read, so whether offers exist is unknown — this is not an empty offer book. Use Retry above.</span>
              </p>
            ) : offers.length ? (
              <div tabIndex={0} role="region" aria-label={"Offers for " + name} className="overflow-x-auto rounded-2xl border border-line bg-surface">
                <table className="w-full min-w-[640px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line text-[11px] text-faint">
                      <th scope="col" className="px-4 py-3 font-medium"><span className="inline-flex items-center gap-1.5"><HandCoins size={14} aria-hidden="true" />Offer</span></th>
                      <th scope="col" className="px-4 py-3 font-medium"><span className="inline-flex items-center gap-1.5"><Grid2X2 size={14} aria-hidden="true" />Item</span></th>
                      <th scope="col" className="px-4 py-3 font-medium"><span className="inline-flex items-center gap-1.5"><Wallet size={14} aria-hidden="true" />From</span></th>
                      <th scope="col" className="px-4 py-3 font-medium"><span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" />Expires</span></th>
                      <th scope="col" className="px-4 py-3 font-medium"><span className="inline-flex items-center gap-1.5"><Landmark size={14} aria-hidden="true" />Source</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {offers.map((offer) => (
                      <tr key={offer.id} className="border-b border-line/60 last:border-0 hover:bg-paper/[.03]">
                        <td className="num px-4 py-3 text-[13px] font-semibold text-paper">
                          {offer.priceEth !== null ? <span className="inline-flex items-center gap-1.5"><EthIcon size={11} className="text-accent-2" />{formatEth(offer.priceEth)} ETH</span> : <span>{offer.amount ? formatPaymentAmount(BigInt(offer.amount), offer.paymentToken) : "—"}</span>}
                        </td>
                        <td className="px-4 py-3 text-[13px]">
                          {offer.tokenId !== null ? (
                            <Link href={"/items/" + encodeURIComponent(offer.itemId) + "/"} className="inline-flex min-h-11 items-center text-paper hover:underline">
                              {name} <span className="num text-faint">#{offer.tokenId}</span>
                            </Link>
                          ) : (
                            <span className="text-mute">Any item</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11.5px] text-mute">
                          {offer.from ? (
                            <Link href={"/profile/view/?address=" + offer.from} className="inline-flex min-h-11 items-center hover:text-paper hover:underline">
                              {shortAddress(offer.from)}
                            </Link>
                          ) : "—"}
                        </td>
                        <td className="num px-4 py-3 text-[12.5px] text-mute">
                          {offer.expiresAt ? <span title={new Date(offer.expiresAt * 1000).toLocaleString()}>{new Date(offer.expiresAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</span> : "—"}
                        </td>
                        <td className="px-4 py-3 text-[12px] text-mute">
                          <span className="inline-flex items-center gap-1.5">
                            {offer.source === "local" ? <Smartphone size={14} aria-hidden="true" /> : <Landmark size={14} aria-hidden="true" />}
                            {offer.source === "local" ? "This browser" : "Onchain"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState icon={HandCoins} className="rounded-2xl border border-dashed border-line-strong p-10">
                <h2 className="mt-4 text-[16px]">No active offers.</h2>
                <p className="mx-auto mt-2 max-w-[440px] text-[13px] leading-6 text-mute">
                  {chainOffers === null
                    ? "The onchain offer book is not enabled for this deployment yet."
                    : "Offers placed on items in this collection appear here, grouped by currency, best first in each."}
                </p>
              </EmptyState>
            )}
            </>)}
          </section>
        )}
      </div>

      {/* Mobile sticky floor/buy bar: floor + cheapest listed item, always reachable. */}
      {tab === "items" ? <div aria-hidden="true" className="h-[88px] lg:hidden" /> : null}
      {tab === "items" ? <div className="fixed inset-x-3 bottom-3 z-40 lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="flex items-center gap-3 rounded-2xl border border-line-strong bg-ink/95 px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,.55)] backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] text-faint">{cheapestListed ? "Floor · #" + cheapestListed.tokenId : name + " floor"}</p>
            <p className="num truncate text-[15px] font-semibold text-paper">
              {cheapestListed?.priceEth != null ? formatEth(cheapestListed.priceEth) + " ETH" : floor === null ? "No listings in scan" : formatEth(floor) + " ETH"}
            </p>
          </div>
          {cheapestListed ? (
            <Link
              href={"/items/" + encodeURIComponent(cheapestListed.id) + "/"}
              className="focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full bg-paper px-5 text-[13px] font-semibold text-ink"
            >
              View floor item
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setTab("items")}
              className="focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full border border-line-strong px-5 text-[13px] font-semibold text-paper"
            >
              View items
            </button>
          )}
        </div>
      </div> : null}
    </main>
  );
}
