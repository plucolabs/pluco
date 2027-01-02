"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BrowserProvider, Contract, Interface, formatEther } from "ethers";
import { Activity, ArrowLeft, ArrowUpRight, Check, CheckCheck, ChevronRight, Compass, Copy, ExternalLink, Gem, Hash, Info, Landmark, Layers, Loader2, ScrollText, SearchX, Share2, Shapes, ShoppingBag, Tag, TriangleAlert, User, Users, Wallet } from "lucide-react";
import { EmptyState } from "@/components/ui/market-icons";
import { useCatalog } from "@/lib/market/use-catalog";
import { loadItemById, type LoadedItem } from "@/lib/market/catalog";
import { buyPreflight, excludeWashSales, OFFERS_DISABLED_MESSAGE, WASH_EXCLUSION_NOTE } from "@/lib/market/display-core";
import { ethLabel, formatEth, shortAddress, timeAgo } from "@/lib/market/format";
import { traitShare } from "@/lib/market/rarity";
import { ActivityEvent, MarketItem } from "@/lib/market/types";
import { readMarketActivity } from "@/lib/market/activity";
import { priceHistoryFor, useLifetimeIndex } from "@/lib/market/indexer";
import { OwnershipHistory } from "@/components/market/ownership-history";
import { ActivityTable } from "@/components/market/activity-table";
import { PriceSpark } from "@/components/market/price-chart";
import { useWallet } from "@/components/account/wallet-provider";
import { trackWalletActivity } from "@/lib/wallet/activity";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { basescanAddress, readMarketFee } from "@/lib/onchain";
import { getBaseProvider, waitForReceipt, explainRpcError } from "@/lib/rpc";
import { marketplaceVersionFor, saleBreakdown, type MarketplaceConfigLike } from "@/lib/market/sale-math";
import {
  ERC20_ABI,
  decodeListingTuple,
  formatPaymentAmount,
  isEthPayment,
  marketplaceAbi,
  marketplaceKindFor,
  paymentTokenInfo,
} from "@/lib/contracts";
import { unknownPaymentTokenReason } from "@/components/creator/batch-c-core";
import { metadataMutabilityWarning } from "@/lib/market/uri";
import { GatewayImg } from "@/components/ui/gateway-img";
import { assertBaseAndAccount, classifyTxError, isAllowedMarketplace } from "@/lib/tx-errors";
import { ensureTokenApproval, estimateGasWei, readNftApproval, requireGasBalance, staticCallOrThrow } from "@/lib/market/trade-preflight";
import { ACTIVITY_WINDOW_LABEL, CATALOG_SCAN_NOTE } from "@/lib/market/collection-stats";
import { ArtworkUnavailable } from "@/components/market/generative-tile";
import { ListingManager } from "@/components/market/listing-manager";
import { OfferPanel } from "@/components/market/offer-panel";
import { WalletButton } from "@/components/account/wallet-button";
import { WatchButton } from "@/components/market/watch-button";
import { formatUsd, useEthUsd } from "@/lib/eth-price";
import { ItemGrid } from "@/components/market/item-card";
import { XIcon } from "@/components/ui/brand-icons";
import { SITE_ORIGIN } from "@/lib/seo";

const marketInterface = new Interface(["function buy(uint256 listingId)"]);
const NFT_PREFLIGHT_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function approve(address to, uint256 tokenId)",
];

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
            <p title={trait.type} className="truncate text-[10px] uppercase tracking-[.16em] text-faint">{trait.type}</p>
            <p title={trait.value} className="mt-1 truncate text-[13px] text-paper">{trait.value}</p>
            <p className="num mt-0.5 flex items-center gap-1 text-[11px] text-mute"><Users size={14} aria-hidden="true" className="text-faint" />{share === null ? "—" : share.toFixed(1) + "% of listed in this collection"}</p>
          </div>
        );
      })}
    </div>
  );
}

export function ItemDetail({ id: idProp }: { id?: string } = {}) {
  const params = useSearchParams();
  const id = (idProp || params.get("id") || "").trim();
  const { loading, catalog, error, reload, stale, catalogAgeSeconds } = useCatalog();
  const { account, provider, switchChain } = useWallet();
  const { rate: ethUsdRate } = useEthUsd();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [purchaseComplete, setPurchaseComplete] = useState(false);
  const [copied, setCopied] = useState(false);
  const buyInFlight = useRef(false);
  const [buyUnknown, setBuyUnknown] = useState<string | null>(null);
  const [shortfall, setShortfall] = useState<{ neededWei: string; balanceWei: string; gasWei: string | null; shortfallWei: string } | null>(null);
  // null = config not read yet; the offer CTA is only sold once enabled is known true.
  const [offersEnabled, setOffersEnabled] = useState<boolean | null>(null);
  // Configured marketplace set, to pick V1 vs unified sale math for the
  // listing's own settlement contract. Null until read (conservative V1).
  const [marketConfig, setMarketConfig] = useState<MarketplaceConfigLike | null>(null);
  const [resolveNonce, setResolveNonce] = useState(0);
  useEffect(() => {
    let live = true;
    void loadChainConfig().then((config) => {
      if (!live) return;
      setOffersEnabled(config.marketplaceOffersEnabled === true);
      setMarketConfig(config);
    }).catch(() => { if (live) setOffersEnabled(false); });
    return () => { live = false; };
  }, []);
  const [shared, setShared] = useState(false);

      const catalogItem = useMemo(() => catalog?.items.find((row) => row.id.toLowerCase() === id.toLowerCase()) ?? null, [catalog, id]);
      const [resolvedItem, setResolvedItem] = useState<{ id: string; item: LoadedItem | null; error?: string } | null>(null);
      const isTokenId = /^0x[a-fA-F0-9]{40}:\d+$/.test(id);

      // Tokens that are owned but not listed are not in the listing catalog; read them from chain.
      useEffect(() => {
        if (loading || catalogItem || !isTokenId) return;
        let live = true;
        void loadItemById(id).then((row) => {
          if (live) setResolvedItem({ id, item: row });
        }).catch((cause: unknown) => {
          // RPC failure is unknown, not "no such token".
          if (live) setResolvedItem({ id, item: null, error: cause instanceof Error ? cause.message : "Could not read this token from Base." });
        });
        return () => { live = false; };
      }, [loading, catalogItem, isTokenId, id, resolveNonce]);

      const item = catalogItem ?? (resolvedItem && resolvedItem.id === id ? resolvedItem.item : null);
      const listingUnknown = Boolean(item && !catalogItem && (item as LoadedItem).listingUnknown);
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
  const lifetime = useLifetimeIndex();
  const [activityError, setActivityError] = useState("");
  const [activityNonce, setActivityNonce] = useState(0);
  const [activityLoadedKey, setActivityLoadedKey] = useState("");
  const itemId = item?.id;
  const activityKey = itemId ? itemId + ":" + activityNonce : "";
  const activityLoading = Boolean(itemId) && activityLoadedKey !== activityKey;

  useEffect(() => {
    if (!itemId) return;
    let live = true;
    void readMarketActivity().then((page) => {
      if (!live) return;
      setEvents(page.events.filter((event) => event.itemId === itemId));
      setActivityError("");
    }).catch((cause: unknown) => {
      if (!live) return;
      // Keep already-loaded events; a failed refresh is not an empty history.
      setActivityError(explainRpcError(cause));
    }).finally(() => {
      if (live) setActivityLoadedKey(activityKey);
    });
    return () => { live = false; };
  }, [itemId, activityNonce, activityKey]);

  // Price breakdown from live contract reads: marketplace feeBps on the
  // listing's own marketplace, and EIP-2981 royaltyInfo for this token.
  // Unknowns stay null and render as dashes, never estimates.
  const [breakdown, setBreakdown] = useState<{ key: string; feeBps: number | null; royaltyWei: string | null } | null>(null);
  const priceWeiForBreakdown = item?.priceAmount ?? item?.priceWei ?? null;
  const listingMarketplace = item?.listingMarketplace ?? null;
  const collectionKeyForBreakdown = item?.collectionKey ?? null;
  const tokenIdForBreakdown = item?.tokenId ?? null;
  // Keyed by item + exact price + payment token + marketplace: a price
  // change (royalty is price-dependent) clears the stale breakdown
  // instead of showing the old royalty against the new price.
  const breakdownKey = itemId && priceWeiForBreakdown
    ? itemId + ":" + priceWeiForBreakdown + ":" + (item?.paymentToken ?? "") + ":" + (listingMarketplace ?? "")
    : "";
  useEffect(() => {
    if (!itemId || !priceWeiForBreakdown || !collectionKeyForBreakdown || tokenIdForBreakdown === null) return;
    let live = true;
    const provider = getBaseProvider();
    const feePromise = listingMarketplace
      ? new Contract(listingMarketplace, ["function feeBps() view returns (uint96)"], provider).feeBps()
          .then((bps: bigint) => Number(bps))
          .catch(() => null)
      : readMarketFee().then((percent) => (percent === null ? null : Math.round(percent * 100))).catch(() => null);
    // EIP-2981 royalty is only read when the collection advertises the
    // interface (0x2a55205a). Not supported = no royalty; interface check
    // itself failing = unknown (null), never assumed zero.
    const nftRead = new Contract(
      collectionKeyForBreakdown,
      [
        "function supportsInterface(bytes4 interfaceId) view returns (bool)",
        "function royaltyInfo(uint256 tokenId, uint256 salePrice) view returns (address receiver, uint256 amount)",
      ],
      provider
    );
    const royaltyPromise = nftRead.supportsInterface("0x2a55205a")
      .then(async (supported: boolean) => {
        if (!supported) return "0";
        const row = await nftRead.royaltyInfo(tokenIdForBreakdown, BigInt(priceWeiForBreakdown)) as [string, bigint];
        return row[0] === "0x0000000000000000000000000000000000000000" ? "0" : BigInt(row[1]).toString();
      })
      .catch(() => null);
    void Promise.all([feePromise, royaltyPromise]).then(([feeBps, royaltyWei]) => {
      if (live) setBreakdown({ key: breakdownKey, feeBps, royaltyWei });
    });
    return () => { live = false; };
  }, [itemId, priceWeiForBreakdown, listingMarketplace, collectionKeyForBreakdown, tokenIdForBreakdown, breakdownKey]);
  const currentBreakdown = breakdown && breakdownKey && breakdown.key === breakdownKey ? breakdown : null;

  // Mutable-host metadata warning for the provenance block: read the
  // tokenURI itself (the catalog item does not carry it).
  const [tokenUri, setTokenUri] = useState<{ forId: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (!itemId || !collectionKeyForBreakdown || tokenIdForBreakdown === null) return;
    let live = true;
    void new Contract(collectionKeyForBreakdown, ["function tokenURI(uint256 tokenId) view returns (string)"], getBaseProvider())
      .tokenURI(tokenIdForBreakdown)
      .then((uri: string) => { if (live) setTokenUri({ forId: itemId, uri: String(uri) }); })
      .catch(() => { if (live) setTokenUri({ forId: itemId, uri: null }); });
    return () => { live = false; };
  }, [itemId, collectionKeyForBreakdown, tokenIdForBreakdown]);
  const metadataWarning = tokenUri && tokenUri.forId === itemId
    ? metadataMutabilityWarning(tokenUri.uri)
    : null;

  // Navigating to another item clears purchase feedback during render, which
  // avoids a state-resetting effect.
  const [renderedId, setRenderedId] = useState(id);
  if (renderedId !== id) {
    setRenderedId(id);
    setNotice("");
    setTransactionHash("");
    setPurchaseComplete(false);
    setBuyUnknown(null);
    setShortfall(null);
  }

  const isOwnListing = Boolean(item?.seller && account && item.seller.toLowerCase() === account.toLowerCase());
  // Sale math follows the marketplace this listing settles on: legacy
  // listings keep V1 underflow semantics, unified listings cap royalty.
  const listingVersion = marketplaceVersionFor(item?.listingMarketplace, marketConfig ?? {});
  const priceAmount = item?.priceAmount ?? item?.priceWei ?? null;
  const isListed = Boolean(item && item.listingId !== null && priceAmount);
  const unknownPaymentToken = isListed
    ? unknownPaymentTokenReason(item?.paymentSymbol ?? paymentTokenInfo(item?.paymentToken).symbol, item?.paymentToken)
    : null;
  const saleWouldRevert = Boolean(
    priceAmount && currentBreakdown && item &&
    currentBreakdown.feeBps !== null && currentBreakdown.royaltyWei !== null &&
    saleBreakdown(listingVersion, BigInt(priceAmount), currentBreakdown.feeBps, BigInt(currentBreakdown.royaltyWei)).wouldRevert
  );

  async function buy() {
    if (buyInFlight.current) return;
    if (buyUnknown !== null) { setNotice("A previous purchase was submitted, outcome unknown — check BaseScan and unlock below before buying again."); return; }
    if (!item || item.listingId === null || !priceAmount) return;
    if (isOwnListing) { setNotice("You listed this item, so you cannot buy it from yourself."); return; }
    if (saleWouldRevert) { setNotice("This listing cannot settle: the royalty exceeds the price minus the marketplace fee, so a purchase would revert onchain."); return; }
    if (unknownPaymentToken) { setNotice(unknownPaymentToken); return; }
    if (!provider || !account) { setNotice("Connect a wallet to buy this piece."); return; }
    buyInFlight.current = true;
    let sentHash = "";
    setBusy(true);
    setShortfall(null);
    setNotice("");
    setTransactionHash("");
    try {
      const config = await loadChainConfig();
      const settlementMarketplace = item.listingMarketplace || config.marketplace;
      if (!settlementMarketplace || config.chainId !== BASE_MAINNET) throw new Error("Marketplace configuration is not valid for Base.");
      // Settlement must be the configured marketplace (or legacy predecessor),
      // never an arbitrary contract a catalog row points at.
      if (!isAllowedMarketplace(settlementMarketplace, config)) {
        throw new Error("This listing's settlement contract (" + settlementMarketplace + ") is not the configured PLUCO marketplace. Purchase aborted — nothing was sent.");
      }
      try {
        await switchChain(BASE_MAINNET);
      } catch (switchError) {
        // Tag it so classification reports a network-switch rejection,
        // not a rejected transaction signature.
        throw Object.assign(
          switchError instanceof Error ? switchError : new Error("Network switch to Base was not approved."),
          { code: "CHAIN_SWITCH_REJECTED" }
        );
      }
      const wallet = new BrowserProvider(provider as never);
      const signer = await wallet.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([wallet.getNetwork(), signer.getAddress()]);
        assertBaseAndAccount(network.chainId, address, account);
      };
      await assertNow();
      // Re-read the listing fresh: never send against a stale catalog row.
      const kind = marketplaceKindFor(settlementMarketplace, config);
      const marketRead = new Contract(settlementMarketplace, [...marketplaceAbi(kind)], getBaseProvider());
      const freshRow = await marketRead.listings(item.listingId);
      const freshDecoded = decodeListingTuple(freshRow);
      if (!freshDecoded) throw new Error("The listing could not be decoded from Base. Purchase aborted — nothing was sent.");
      const [freshSeller, freshCollection, freshTokenId, freshPrice, freshActive] = [
        freshDecoded.seller, freshDecoded.collection, freshDecoded.tokenId, freshDecoded.price, freshDecoded.active,
      ];
      if (freshDecoded.paymentToken.toLowerCase() !== (item.paymentToken ?? "0x0000000000000000000000000000000000000000").toLowerCase()) {
        reload();
        throw new Error("The listing payment token changed since this page loaded. Purchase aborted — review the listing before buying.");
      }
      if (!freshActive) throw new Error("This listing is no longer active on Base. Purchase aborted — refresh to see current listings.");
      if (freshPrice !== BigInt(priceAmount)) {
        reload();
        throw new Error("The listing price changed to " + formatPaymentAmount(freshPrice, freshDecoded.paymentToken) + " since this page loaded. Purchase aborted — review the new price before buying.");
      }
      if (freshSeller.toLowerCase() !== (item.seller ?? "").toLowerCase()) {
        reload();
        throw new Error("The listing seller changed since this page loaded. Purchase aborted — refresh before buying.");
      }
      if (freshSeller.toLowerCase() === account.toLowerCase()) throw new Error("You listed this item, so you cannot buy it from yourself.");
      const freshUnknownToken = unknownPaymentTokenReason(
        paymentTokenInfo(freshDecoded.paymentToken).symbol, freshDecoded.paymentToken);
      if (freshUnknownToken) throw new Error(freshUnknownToken);
      if (freshCollection.toLowerCase() !== item.collectionKey.toLowerCase() || freshTokenId !== BigInt(item.tokenId)) {
        throw new Error("This listing no longer matches the item shown. Purchase aborted.");
      }
      if (config.registry) {
        const registry = new Contract(config.registry, ["function isActive(address) view returns (bool)"], getBaseProvider());
        const active = await registry.isActive(item.collectionKey);
        if (!active) throw new Error("Collection is delisted in the registry. Purchase aborted.");
      }
      const data = marketInterface.encodeFunctionData("buy", [item.listingId]);
      const ethPayment = isEthPayment(freshDecoded.paymentToken);
      const tx = {
        from: account,
        to: settlementMarketplace,
        data,
        value: ethPayment ? "0x" + BigInt(priceAmount).toString(16) : "0x0",
      };
      // NFT-side preflight before any token approval is requested: the
      // seller must still own the token and the marketplace must still
      // be approved to transfer it, or buy() would revert after the
      // buyer already granted an ERC-20 allowance.
      const nftRead = new Contract(item.collectionKey, NFT_PREFLIGHT_ABI, getBaseProvider());
      const currentOwner = String(await nftRead.ownerOf(BigInt(item.tokenId)));
      if (currentOwner.toLowerCase() !== freshSeller.toLowerCase()) {
        throw new Error("The seller no longer owns this token (owner is now " + currentOwner + "), so this listing cannot settle. Purchase aborted — nothing was sent.");
      }
      const marketplaceApproved = await readNftApproval({
        nft: nftRead as never, tokenId: BigInt(item.tokenId),
        owner: freshSeller, operator: settlementMarketplace,
      });
      if (!marketplaceApproved) {
        throw new Error("The seller has not approved the marketplace to transfer this token, so a purchase would revert onchain. Purchase aborted — nothing was sent and no token approval was requested. The seller needs to re-approve or relist.");
      }
      if (!ethPayment) {
        // ERC-20 settlement: balance + allowance preflight, exact-amount
        // approval when short (simulated, false-return checked,
        // allowance re-read), then re-verify the listing before buying.
        const token = new Contract(freshDecoded.paymentToken, [...ERC20_ABI], signer);
        const approval = await ensureTokenApproval({
          token: token as never,
          account,
          spender: settlementMarketplace,
          amount: BigInt(priceAmount),
          amountText: formatPaymentAmount(BigInt(priceAmount), freshDecoded.paymentToken),
          formatAmount: (value) => formatPaymentAmount(value, freshDecoded.paymentToken),
          purpose: "purchase",
          assertNow,
          waitReceipt: (tx, label) => waitForReceipt(tx as never, label),
          onNotice: setNotice,
          onSubmitted: (hash) => { sentHash = hash; setTransactionHash(hash); trackWalletActivity(account, "approval", "Approve payment token on Base", hash); },
        });
        if (approval.approvedNow) {
          const after = decodeListingTuple(await marketRead.listings(item.listingId));
          if (!after || !after.active || after.price !== BigInt(priceAmount) ||
              after.paymentToken.toLowerCase() !== freshDecoded.paymentToken.toLowerCase()) {
            throw new Error("The listing changed after approval. The token approval remains until spent or revoked — purchase aborted.");
          }
        }
      }
      // Balance preflight: price first (an eth_call above the balance
      // reverts misleadingly), then price + estimated gas in exact wei.
      const readProvider = getBaseProvider();
      const balanceWei = await readProvider.getBalance(account);
      const priceWei = ethPayment ? BigInt(priceAmount) : 0n;
      if (balanceWei < priceWei) {
        const check = buyPreflight(balanceWei, priceWei, null);
        setShortfall({ neededWei: check.neededWei.toString(), balanceWei: balanceWei.toString(), gasWei: null, shortfallWei: check.shortfallWei.toString() });
        throw new Error("Insufficient balance: this piece costs " + formatEther(priceWei) + " ETH plus Base gas, and your wallet holds " + formatEther(balanceWei) + " ETH. Fund your wallet below — nothing was sent.");
      }
      await staticCallOrThrow("Purchase", () =>
        readProvider.call({ from: account, to: settlementMarketplace, data, value: BigInt(tx.value) }));
      const gasWei = await estimateGasWei(
        () => signer.estimateGas(tx),
        () => readProvider.getFeeData()
      );
      const check = buyPreflight(balanceWei, priceWei, gasWei);
      if (!check.ok) {
        setShortfall({ neededWei: check.neededWei.toString(), balanceWei: balanceWei.toString(), gasWei: gasWei?.toString() ?? null, shortfallWei: check.shortfallWei.toString() });
        throw new Error("Insufficient balance for price plus estimated gas: you need about " + formatEther(check.neededWei) + " ETH and hold " + formatEther(balanceWei) + " ETH (short " + formatEther(check.shortfallWei) + " ETH). Fund your wallet below — nothing was sent.");
      }
      // Gas must be payable from what remains after the price (for
      // ERC-20 listings, from the whole ETH balance): an unknown gas
      // estimate with nothing left for gas fails here, not in-wallet.
      requireGasBalance(balanceWei - priceWei, gasWei, (wei) => formatEther(wei), "complete this purchase");
      await assertNow(); // chain + account immediately before signing
      const sent = await signer.sendTransaction(tx);
      sentHash = sent.hash;
      setTransactionHash(sent.hash);
      trackWalletActivity(account, "buy", "Buy item on Base", sent.hash);
      setNotice("Transaction submitted.");
      const receipt = await waitForReceipt(sent, "Purchase");
      if (!receipt || receipt.status !== 1) throw new Error("Purchase transaction was not confirmed successfully.");
      setPurchaseComplete(true);
      setNotice("Purchase confirmed.");
      // Re-read catalog + activity so the sold listing and sale event
      // replace the pre-purchase state instead of lingering.
      reload();
      setActivityNonce((value) => value + 1);
    } catch (err) {
      const classified = classifyTxError(err, "Transaction failed. Check BaseScan before retrying.");
      if (classified.kind === "receipt-timeout") {
        setBuyUnknown(classified.txHash ?? sentHash);
        if (classified.txHash) setTransactionHash(classified.txHash);
      }
      setNotice(classified.message);
    } finally {
      buyInFlight.current = false;
      setBusy(false);
    }
  }

      if (loading || pendingResolve) {
        // Dimension-matched skeleton (breadcrumb, square art, buy panel)
        // so the loaded item replaces it without layout shift.
        return (
          <div aria-busy="true">
            <p className="sr-only" role="status">Reading this item…</p>
            <div className="h-11 w-56 animate-pulse rounded-full bg-surface-2" aria-hidden="true" />
            <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]" aria-hidden="true">
              <div className="aspect-square animate-pulse rounded-3xl border border-line bg-surface-2" />
              <div className="space-y-3">
                <div className="h-8 w-2/3 animate-pulse rounded-full bg-surface-2" />
                <div className="h-4 w-1/2 animate-pulse rounded-full bg-surface-2" />
                <div className="h-24 animate-pulse rounded-2xl border border-line bg-surface-2" />
                <div className="h-11 animate-pulse rounded-full bg-surface-2" />
              </div>
            </div>
          </div>
        );
      }

  if (!item) {
    return (
      <EmptyState icon={SearchX} className="items-start text-left">
        <p className="eyebrow mt-4">Not found</p>
        <h1 className="mt-3 text-[23px]">No item at that id.</h1>
        <p className="mt-2 max-w-[460px] text-[13px] leading-6 text-body">{resolvedItem?.error ? "This token could not be read from Base right now (" + resolvedItem.error + ") — that does not mean it does not exist. Retry in a moment." : error ?? "The id does not match anything in the current catalog."}</p>
        <Link href="/explore" className="btn mt-5 text-[12px]"><ArrowLeft size={14} aria-hidden="true" />Back to explore</Link>
      </EmptyState>
    );
  }

  const usdLabel = formatUsd(item.priceEth, ethUsdRate);

  return (
    <article className="pb-24 lg:pb-0">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[12px] text-faint">
        <Link href="/explore" className="inline-flex min-h-11 items-center gap-1.5 hover:text-paper"><Compass size={14} aria-hidden="true" />Explore</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <Link href={"/collections/" + item.collectionKey + "/"} className="inline-flex min-h-11 items-center hover:text-paper">{item.collectionName}</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span className="num inline-flex items-center gap-1 text-paper" aria-current="page"><Hash size={14} aria-hidden="true" />{item.tokenId}</span>
      </nav>

          <h1 className="sr-only">{item.name}</h1>
          <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
            <div>
              <div className="relative aspect-square overflow-hidden rounded-3xl border border-line bg-surface-2">
            {item.image ? (
              <GatewayImg src={item.image} alt={item.name} loading="eager" fetchPriority="high" decoding="async" className="h-full w-full object-contain" />
            ) : (
              <ArtworkUnavailable label={item.name} />
            )}
          </div>

          <div className="mt-8">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-[15px] font-medium"><Shapes size={16} aria-hidden="true" className="text-mute" />Traits</h2>
              {item.rarityRank !== null ? <p className="num inline-flex items-center gap-1.5 text-[11.5px] text-faint"><Gem size={14} aria-hidden="true" />Rarity rank {item.rarityRank} of {siblings.length} listed in scan</p> : null}
            </div>
            <div className="mt-3"><TraitGrid item={item} siblings={siblings} /></div>
          </div>

          <OwnershipHistory collection={item.collectionKey} tokenId={item.tokenId} />

          <div className="mt-8">
            <h2 className="flex items-center gap-2 text-[15px] font-medium"><Activity size={16} aria-hidden="true" className="text-mute" />Recent activity</h2>
            <p className="mt-1 text-[11px] leading-5 text-faint">Marketplace events for this token in the {ACTIVITY_WINDOW_LABEL}. Older events are in the full activity feed.</p>
            <div className="mt-3">
              {activityLoading ? (
                <p role="status" className="flex items-center gap-2 border border-line bg-surface px-4 py-6 text-[12.5px] text-faint"><Loader2 size={14} aria-hidden="true" className="animate-spin" />Reading recent activity from Base…</p>
              ) : (
                <>
                  {activityError && events.length ? <p role="alert" className="mb-3 flex items-center gap-2 text-xs text-mute"><TriangleAlert size={14} aria-hidden="true" />{activityError}</p> : null}
                  {activityError && !events.length ? (
                    <p role="alert" className="flex items-start gap-2.5 border border-line bg-surface px-4 py-6 text-[12.5px] leading-6 text-mute">
                      <TriangleAlert size={14} aria-hidden="true" className="mt-1 shrink-0" />
                      <span>Recent activity for this token could not be read, so whether events exist is unknown — this is not an empty history. {activityError}{" "}
                        <button type="button" onClick={() => setActivityNonce((n) => n + 1)} className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-[11px] text-paper">Retry</button>
                      </span>
                    </p>
                  ) : (
                    <ActivityTable events={events} empty="No marketplace events for this token in the recent activity window. See the full activity feed for older records." />
                  )}
                </>
              )}
            </div>
          </div>

          <div className="mt-8">
            <h2 className="flex items-center gap-2 text-[15px] font-medium"><Activity size={16} aria-hidden="true" className="text-mute" />Price history</h2>
            <p className="mt-1 text-[11px] leading-5 text-faint">
              {lifetime.complete
                ? "Every list, price change and sale for this token since marketplace deployment, read from Base in this browser."
                : lifetime.cache.scannedTo >= lifetime.cache.scannedFrom
                  ? `List, price-change and sale events found in blocks ${lifetime.cache.scannedFrom.toLocaleString()}–${lifetime.cache.scannedTo.toLocaleString()} so far; older history fills in over visits (free RPC limits).`
                  : "Reading price history from Base…"}
            </p>
            {(() => {
              const points = itemId ? priceHistoryFor(excludeWashSales(lifetime.cache.events), itemId) : [];
              if (!points.length) return <p className="mt-3 border border-line bg-surface px-4 py-6 text-[12.5px] text-faint">No list or sale events for this token in the history read so far.</p>;
              return (
                <div className="mt-3 border border-line bg-surface px-4 py-4">
                  <PriceSpark points={points} width={320} height={64} />
                  <ul className="mt-3 divide-y divide-line">
                    {[...points].reverse().slice(0, 12).map((point, i) => (
                      <li key={point.t + "-" + i} className="num flex min-h-11 items-center justify-between gap-3 py-1 text-[12.5px] text-body">
                        <span className="capitalize">{point.kind === "update" ? "Price change" : point.kind}</span>
                        <span>{point.p} ETH</span>
                        <span className="text-faint">{new Date(point.t * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}
          </div>
        </div>

        <div id="buy-panel" className="scroll-mt-20 lg:sticky lg:top-[72px] lg:max-h-[calc(100dvh-88px)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.2em] text-faint"><Layers size={14} aria-hidden="true" />{item.collectionName}</p>
              <div className="mt-2 flex items-start justify-between gap-3">
                <p aria-hidden="true" className="text-[26px] leading-tight">{item.name}</p>
                <WatchButton id={item.id} name={item.name} variant="inline" className="mt-1" />
              </div>

          <p className="mt-2 flex items-center gap-2 text-[12px] text-mute">
            <span className="inline-flex items-center gap-1 border border-line-strong px-1.5 py-0.5 text-[10px] uppercase tracking-[.12em] text-paper"><Landmark size={14} aria-hidden="true" />On Base</span>
            <span className="num inline-flex items-center gap-1"><Hash size={14} aria-hidden="true" />Token {item.tokenId}</span>
          </p>

              <div className="mt-5 rounded-2xl border border-line bg-surface p-5">
                <p className="flex items-center gap-1.5 text-[11px] text-faint"><Tag size={14} aria-hidden="true" />Current price</p>
                <p className="num mt-1 break-all text-[26px] font-semibold text-paper">{priceAmount ? formatPaymentAmount(BigInt(priceAmount), item.paymentToken) : listingUnknown ? "Listing unknown" : item.priceEth === null ? "Not listed" : formatEth(item.priceEth) + " ETH"}{usdLabel ? <span className="ml-2 align-middle text-[15px] font-normal text-mute" title="Approximate USD value at the current ETH price (CoinGecko)">≈ {usdLabel}</span> : null}</p>
            {item.seller ? <p className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-faint"><Wallet size={14} aria-hidden="true" />seller {shortAddress(item.seller)}{isOwnListing ? <span className="font-sans text-mute">(you)</span> : null}</p> : null}
            {priceAmount ? (() => {
              const priceWei = BigInt(priceAmount);
              const current = currentBreakdown;
              const royaltyRaw = current && current.royaltyWei !== null ? BigInt(current.royaltyWei) : null;
              // Version-aware: V1 caps royalty at gross then underflows
              // (buy reverts) past price - fee; unified caps at price - fee.
              const math = current && current.feeBps !== null && royaltyRaw !== null
                ? saleBreakdown(listingVersion, priceWei, current.feeBps, royaltyRaw)
                : null;
              const feeWei = math?.feeWei ?? (current && current.feeBps !== null ? (priceWei * BigInt(current.feeBps)) / 10000n : null);
              const royaltyWei = math?.royaltyWei ?? royaltyRaw;
              const sellerWei = math ? math.sellerWei : null;
              const wouldRevert = math?.wouldRevert ?? false;
              const eth = (wei: bigint | null) => wei === null ? "—" : formatPaymentAmount(wei, item.paymentToken);
              const pct = (wei: bigint | null) => wei === null || priceWei === 0n ? "" : " (" + (Number((wei * 10000n) / priceWei) / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + "%)";
              return (
                <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-[12px]" aria-label="Price breakdown">
                  <div className="flex justify-between gap-3"><dt className="text-faint">Price</dt><dd className="num text-paper">{eth(priceWei)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-faint">Marketplace fee{current && current.feeBps !== null ? " (" + (current.feeBps / 100) + "%)" : ""}</dt><dd className="num text-body">{current ? eth(feeWei) : "Reading…"}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-faint">Creator royalty{pct(royaltyWei)}</dt><dd className="num text-body">{current ? eth(royaltyWei) : "Reading…"}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-faint">Seller receives</dt><dd className="num text-paper">{!current ? "Reading…" : wouldRevert ? "— sale would revert" : eth(sellerWei)}</dd></div>
                  {wouldRevert ? (
                    <p role="alert" className="pt-1 text-[11px] leading-5 text-gold">
                      This listing cannot settle on the deployed marketplace: the creator royalty exceeds the price
                      minus the marketplace fee, so a purchase would revert onchain. The seller needs to reprice or
                      lower the royalty before anyone can buy it.
                    </p>
                  ) : null}
                  <p className="pt-1 text-[11px] leading-5 text-faint">Fee and royalty are read from the contracts at display time and deducted from the price. Gas is paid separately by the buyer and is not included.</p>
                </dl>
              );
            })() : null}

            <div className="mt-4 flex flex-col gap-2">
              {listingUnknown ? (
                <div className="border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <p className="flex items-start gap-2">
                    <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span>The active listing for this token could not be read from Base, so whether it is listed is unknown — this is not a &ldquo;not listed&rdquo; result.</span>
                  </p>
                  <button type="button" onClick={() => { setResolvedItem(null); setResolveNonce((value) => value + 1); reload(); }} className="btn-secondary mt-2 px-3 text-[12px]">Retry listing read</button>
                </div>
              ) : !isListed && item.priceEth === null ? (
                <p className="flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>Nothing is listed for this token.{offersEnabled === false ? " " + OFFERS_DISABLED_MESSAGE : ""}</span>
                </p>
              ) : item.listingId === null ? (
                <p className="flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>This token has no active marketplace listing and cannot be purchased here.</span>
                </p>
              ) : !account ? (
                <div className="flex flex-col gap-2">
                  <p className="text-[12px] leading-5 text-mute">Log in or connect a wallet to buy this piece.</p>
                  <WalletButton />
                </div>
              ) : (
                <>
                <button type="button" onClick={() => void buy()} disabled={busy || purchaseComplete || isOwnListing || saleWouldRevert || buyUnknown !== null || Boolean(unknownPaymentToken)} className="btn justify-center text-[12.5px] disabled:opacity-50">
                  {busy ? <><Loader2 size={14} aria-hidden="true" className="animate-spin" />Buying…</> : purchaseComplete ? <><CheckCheck size={14} aria-hidden="true" />Purchased</> : isOwnListing ? <><Wallet size={14} aria-hidden="true" />You listed this item</> : unknownPaymentToken ? <><TriangleAlert size={14} aria-hidden="true" />Unknown payment token — buying blocked</> : saleWouldRevert ? <><TriangleAlert size={14} aria-hidden="true" />Sale would revert — see breakdown</> : buyUnknown !== null ? <><TriangleAlert size={14} aria-hidden="true" />Outcome unknown — check BaseScan</> : <><ShoppingBag size={14} aria-hidden="true" />Buy now{priceAmount ? " for exactly " + formatPaymentAmount(BigInt(priceAmount), item.paymentToken) : ""}</>}
                </button>
                {unknownPaymentToken ? <p role="alert" className="text-[12px] leading-5 text-gold">{unknownPaymentToken}</p> : null}
                </>
              )}
              {isListed && offersEnabled === true ? (
                <a href="#make-offer" className="btn-secondary flex min-h-11 items-center justify-center gap-1.5 text-[12.5px]">
                  <Tag size={14} aria-hidden="true" /> Make an offer
                </a>
              ) : isListed && offersEnabled === false ? (
                <p className="flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-mute">
                  <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>{OFFERS_DISABLED_MESSAGE}</span>
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <a
                  href={"https://twitter.com/intent/tweet?text=" + encodeURIComponent(item.name + " on PLUCO — collect art on Base") + "&url=" + encodeURIComponent(SITE_ORIGIN + "/items/" + encodeURIComponent(item.id) + "/")}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Share this item on X"
                  className="btn-secondary flex min-h-11 flex-1 items-center justify-center gap-1.5 text-[11.5px]"
                >
                  <XIcon size={14} aria-hidden="true" /> Share on X
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(item.id);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      } catch {
                        setNotice("Copy failed — your browser blocked clipboard access.");
                      }
                    })();
                  }}
                  className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]"
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copied" : "Copy id"}
                </button>
                <button
                  type="button"
                  aria-label="Share this item"
                  onClick={() => {
                    const url = window.location.href;
                    void (async () => {
                      try {
                        if (navigator.share) {
                          await navigator.share({ title: item.name, url });
                        } else {
                          await navigator.clipboard.writeText(url);
                          setShared(true);
                          setTimeout(() => setShared(false), 1500);
                        }
                      } catch (cause) {
                        if ((cause as { name?: string })?.name !== "AbortError") {
                          setNotice("Share failed — copy the address bar link instead.");
                        }
                      }
                    })();
                  }}
                  className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]"
                >
                  {shared ? <Check size={14} aria-hidden="true" /> : <Share2 size={14} aria-hidden="true" />} {shared ? "Link copied" : "Share"}
                </button>
                <a href={basescanAddress(item.collectionKey)} target="_blank" rel="noreferrer" className="btn-secondary flex flex-1 items-center justify-center gap-1.5 text-[11.5px]">
                  Contract <ExternalLink size={14} aria-hidden="true" />
                </a>
              </div>
            </div>

            {notice ? (
              <p role="status" className="mt-3 break-all border border-line px-3 py-2 text-[11.5px] leading-5 text-body">
                {notice}
                {transactionHash ? <a className="link-underline ml-1.5 inline-flex items-center gap-1 text-paper" href={"https://basescan.org/tx/" + transactionHash} target="_blank" rel="noreferrer">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}
                {buyUnknown !== null ? <button type="button" onClick={() => setBuyUnknown(null)} className="ml-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button> : null}
              </p>
            ) : null}
            {shortfall && account ? (
              <div role="alert" className="mt-3 border border-line px-3 py-3 text-[12px] leading-5 text-body">
                <p className="flex items-start gap-2"><Wallet size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>
                  Needed about <span className="num text-paper">{formatEther(BigInt(shortfall.neededWei))} ETH</span>
                  {shortfall.gasWei !== null ? <> (price + estimated gas <span className="num">{formatEther(BigInt(shortfall.gasWei))} ETH</span>; actual gas varies)</> : " plus Base gas (gas estimate unavailable)"}
                  ; balance <span className="num text-paper">{formatEther(BigInt(shortfall.balanceWei))} ETH</span>;
                  short <span className="num text-paper">{formatEther(BigInt(shortfall.shortfallWei))} ETH</span>.
                  Send ETH on Base to your wallet address, then buy again.
                </span></p>
                <p className="mt-2 break-all font-mono text-[11px] text-faint">{account}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => { void navigator.clipboard?.writeText(account).then(() => setCopied(true)).catch(() => setNotice("Copy failed — your browser blocked clipboard access.")); }} className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 text-[12px]">
                    <Copy size={14} aria-hidden="true" /> Copy my address
                  </button>
                  <Link href="/connect#fund-wallet" className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 text-[12px]">
                    <Wallet size={14} aria-hidden="true" /> Fund wallet
                  </Link>
                </div>
              </div>
            ) : null}
            {purchaseComplete ? (
              <div className="mt-3 border border-line px-3 py-3 text-[12px] leading-5 text-body" role="status">
                <p className="flex items-center gap-2 font-medium text-paper"><CheckCheck size={14} aria-hidden="true" /> This piece is yours.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {account ? <Link href={"/profile/view/?address=" + account} className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 text-[12px]"><User size={14} aria-hidden="true" /> View in my profile</Link> : null}
                  <Link href={"/sell?collection=" + item.collectionKey + "&tokenId=" + item.tokenId} className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 text-[12px]"><Tag size={14} aria-hidden="true" /> List it for sale</Link>
                  <a href={"https://twitter.com/intent/tweet?text=" + encodeURIComponent("Collected " + item.name + " on PLUCO — art on Base") + "&url=" + encodeURIComponent(SITE_ORIGIN + "/items/" + encodeURIComponent(item.id) + "/")} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-11 items-center gap-1.5 px-3 text-[12px]"><XIcon size={14} aria-hidden="true" /> Share on X</a>
                </div>
              </div>
            ) : null}
          </div>

          {item.listingId !== null && item.seller && priceAmount && account && item.seller.toLowerCase() === account.toLowerCase() ? (
            <ListingManager key={item.id + ":" + item.listingId} listingId={item.listingId} seller={item.seller} priceWei={priceAmount} paymentToken={item.paymentToken} marketplaceAddress={item.listingMarketplace || ""} />
          ) : null}

          <OfferPanel key={item.collectionKey + ":" + item.tokenId + ":" + (account?.toLowerCase() ?? "")} collection={item.collectionKey} tokenId={item.tokenId} />


                  <dl className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-[12px]">
            {[
              { label: "Contract", value: item.collectionKey, icon: ScrollText },
              { label: "Token ID", value: String(item.tokenId), icon: Hash },
              { label: "Chain", value: "Base (8453)", icon: Landmark },
              { label: "Standard", value: "ERC-721", icon: Layers },
              { label: "Collection floor (scan)", value: collection?.floorEth != null ? ethLabel(collection.floorEth) : "—", icon: Tag },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <dt className="flex shrink-0 items-center gap-1.5 text-faint"><Icon size={12} aria-hidden="true" />{label}</dt>
                <dd title={value} className={"num min-w-0 flex-1 truncate text-right text-paper " + (label === "Contract" ? "font-mono text-[11px]" : "")}>{value}</dd>
              </div>
            ))}
          </dl>

          {metadataWarning ? (
            <p role="alert" className="mt-3 flex items-start gap-2 border border-line px-3 py-2.5 text-[12px] leading-5 text-gold">
              <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{metadataWarning}</span>
            </p>
          ) : null}
          <p className="mt-3 text-[11px] leading-5 text-faint">{CATALOG_SCAN_NOTE}{catalog?.listingsScanBoundHit ? " The listing scan hit its safety bound, so older active listings may be missing from counts and floors." : ""}{stale && catalogAgeSeconds !== null ? " The catalog shown was read " + Math.max(1, catalogAgeSeconds ?? 1) + "s ago and is revalidating; the listing is re-read fresh before any purchase." : ""}</p>
          <div className="mt-4 flex items-center justify-between text-[11.5px] text-faint">
            <span className="inline-flex items-center gap-1.5"><Layers size={14} aria-hidden="true" />Collection</span>
            <Link href={"/collections/" + item.collectionKey + "/"} className="flex min-h-11 items-center gap-1 text-paper hover:underline">{collection?.name ?? item.collectionName} <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </div>
        </div>
      </div>

      {(() => {
        const traitKeys = new Set(item.traits.map((t) => t.type + "=" + t.value));
        const similar = siblings
          .filter((row) => row.id !== item.id && (row.listingId !== null || row.priceEth !== null || row.priceAmount))
          .map((row) => ({ row, shared: row.traits.filter((t) => traitKeys.has(t.type + "=" + t.value)).length }))
          .sort((a, b) => b.shared - a.shared || (a.row.priceWei !== null && b.row.priceWei !== null ? (BigInt(a.row.priceWei) < BigInt(b.row.priceWei) ? -1 : BigInt(a.row.priceWei) > BigInt(b.row.priceWei) ? 1 : 0) : (a.row.priceEth ?? Infinity) - (b.row.priceEth ?? Infinity)))
          .slice(0, 8)
          .map((entry) => entry.row);
        const recentSales = excludeWashSales(lifetime.cache.events)
          .filter((event) => event.kind === "sale" && event.itemId.startsWith(item.collectionKey.toLowerCase() + ":"))
          .slice(0, 8);
        if (!similar.length && !recentSales.length) return null;
        return (
          <>
            {recentSales.length ? (
              <section aria-label="Recently sold in this collection" className="mt-10">
                <h2 className="flex items-center gap-2 text-[15px] font-medium"><Activity size={16} aria-hidden="true" className="text-mute" />Recently sold in {item.collectionName}</h2>
                <ul className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {recentSales.map((event) => (
                    <li key={event.id} className="shrink-0">
                      <Link href={"/items/" + encodeURIComponent(event.itemId) + "/"} className="focus-ring flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[12.5px] text-body transition hover:border-line-strong hover:text-paper">
                        <span className="num">#{event.tokenId}</span>
                        <span className="num font-semibold text-paper">{event.priceEth !== null ? formatEth(event.priceEth) + " ETH" : event.priceAmount ? formatPaymentAmount(BigInt(event.priceAmount), event.paymentToken) : "—"}</span>
                        <span className="text-faint">{timeAgo(event.at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-faint">{lifetime.complete ? "From the full indexed sale history." : "From the sale history indexed in this browser so far; older sales fill in over visits."} {WASH_EXCLUSION_NOTE}</p>
              </section>
            ) : null}
            {similar.length ? (
              <section aria-label="Similar listed items" className="mt-10">
                <h2 className="flex items-center gap-2 text-[15px] font-medium"><Layers size={16} aria-hidden="true" className="text-mute" />More from {item.collectionName}</h2>
                <p className="mt-1 text-[11px] text-faint">Other listed items from this collection, most shared traits first, then cheapest.</p>
                <div className="mt-4"><ItemGrid items={similar} /></div>
              </section>
            ) : null}
          </>
        );
      })()}
      <div aria-hidden="true" className="h-[88px] lg:hidden" />
      <div className="fixed inset-x-3 bottom-3 z-40 lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>

        <div className="flex items-center gap-3 rounded-2xl border border-line-strong bg-ink/95 px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,.55)] backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <p title={item.name} className="truncate text-[11px] text-faint">{item.name}</p>
            <p className="num truncate text-[15px] font-semibold text-paper">{listingUnknown ? "Listing unknown" : priceAmount ? formatPaymentAmount(BigInt(priceAmount), item.paymentToken) : item.priceEth === null ? "Not listed" : formatEth(item.priceEth) + " ETH"}</p>
          </div>
          <a href="#buy-panel" className="focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full bg-paper px-5 text-[13px] font-semibold text-ink">{isListed ? "Buy" : "View item"}</a>
        </div>
      </div>
    </article>
  );
}
