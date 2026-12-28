"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BrowserProvider, Contract, Interface, formatEther, parseEther } from "ethers";
import { ExternalLink, Loader2, Store, Tag, TriangleAlert } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/account/wallet-provider";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { BASE_MAINNET, isTokenId, loadChainConfig, short } from "@/lib/chain-config";
import { getBaseProvider, waitForReceipt } from "@/lib/rpc";
import { v1SaleBreakdown } from "@/lib/market/sale-math";
import { invalidateCatalog } from "@/lib/market/use-catalog";
import { assertBaseAndAccount, classifyTxError } from "@/lib/tx-errors";

const ERC721 = [
  "function ownerOf(uint256 tokenId) view returns(address)",
  "function approve(address to,uint256 tokenId)",
  "function getApproved(uint256 tokenId) view returns(address)",
  "function isApprovedForAll(address owner,address operator) view returns(bool)",
  "function supportsInterface(bytes4 interfaceId) view returns(bool)",
  "function royaltyInfo(uint256 tokenId,uint256 salePrice) view returns(address receiver,uint256 amount)",
  "function name() view returns(string)",
];
const MARKET = [
  "function list(address collection,uint256 tokenId,uint256 price) returns(uint256)",
  "function feeBps() view returns(uint96)",
  "function activeListing(address collection,uint256 tokenId) view returns(uint256)",
  "function listings(uint256 listingId) view returns(address seller,address collection,uint256 tokenId,uint256 price,bool active)",
  "event Listed(uint256 indexed listingId,address indexed collection,uint256 indexed tokenId,address seller,uint256 price)",
];
const REGISTRY = [
  "function isRegistered(address collection) view returns(bool)",
  "function isActive(address collection) view returns(bool)",
];
const ERC721_INTERFACE_ID = "0x80ac58cd";
const ERC2981_INTERFACE_ID = "0x2a55205a";
const ZERO = "0x0000000000000000000000000000000000000000";

type Preview = {
  key: string;
  state: "loading" | "ready" | "error";
  error: string;
  isErc721: boolean | null;
  collectionName: string;
  owner: string | null;
  registry: "active" | "inactive" | "unregistered" | "unknown";
  existingListingId: string | null;
  existingSeller: string | null;
  existingPriceWei: bigint | null;
  feeBps: bigint | null;
  royaltyReceiver: string | null;
  royaltyWei: bigint | null;
  approved: boolean | null;
  /** ownerOf read failed for a non-revert reason: unknown, not "not found". */
  ownerUnknown: boolean;
  /** Duplicate-listing check could not be read: listing must block. */
  duplicateUnknown: boolean;
  supportsRoyalty: boolean | null;
};

export default function SellPage() {
  const { account, provider, switchChain, error: walletError } = useWallet();
  const [collection, setCollection] = useState("");
  const [tokenId, setTokenId] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [listedItem, setListedItem] = useState<{ collection: string; tokenId: string; listingId: string } | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const inFlight = useRef(false);
  const [unknownOutcome, setUnknownOutcome] = useState<string | null>(null);

  // Prefill from profile "Sell" links: /sell?collection=0x…&tokenId=1
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedCollection = params.get("collection") ?? "";
    const requestedToken = params.get("tokenId") ?? "";
    queueMicrotask(() => {
      if (/^0x[0-9a-fA-F]{40}$/.test(requestedCollection)) setCollection(requestedCollection);
      if (isTokenId(requestedToken)) setTokenId(requestedToken);
    });
  }, []);

  const collectionValid = /^0x[0-9a-fA-F]{40}$/.test(collection.trim());
  const tokenValid = isTokenId(tokenId.trim());
  let priceWei: bigint | null = null;
  try {
    if (price.trim()) priceWei = parseEther(price.trim());
  } catch {
    priceWei = null;
  }
  const previewKey = [collection.trim().toLowerCase(), tokenId.trim(), priceWei?.toString() ?? "", account?.toLowerCase() ?? "", previewNonce].join(":");
  const currentPreview = preview?.key === previewKey ? preview : null;

  // Live onchain preview: ERC-721 check, registry status, duplicate listing,
  // marketplace fee, EIP-2981 royalty and current approval.
  useEffect(() => {
    if (!collectionValid || !tokenValid) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        setPreview({
          key: previewKey, state: "loading", error: "", isErc721: null, collectionName: "",
          owner: null, registry: "unknown", existingListingId: null, existingSeller: null,
          existingPriceWei: null, feeBps: null, royaltyReceiver: null, royaltyWei: null, approved: null,
          ownerUnknown: false, duplicateUnknown: false, supportsRoyalty: null,
        });
        try {
          const config = await loadChainConfig();
          const read = getBaseProvider();
          const nft = new Contract(collection.trim(), ERC721, read);
          const market = new Contract(config.marketplace, MARKET, read);
          const registry = config.registry ? new Contract(config.registry, REGISTRY, read) : null;
          const id = BigInt(tokenId.trim());
          const [isErc721, name, ownerResult, registered, active, feeBps, activeListing, approvedTo, approvedAll, royalty, supportsRoyalty] =
            await Promise.all([
              nft.supportsInterface(ERC721_INTERFACE_ID).then(Boolean).catch(() => null),
              nft.name().then(String).catch(() => ""),
              nft.ownerOf(id).then((value: string) => ({ owner: String(value), unknown: false }))
                .catch((cause: unknown) => ({ owner: null, unknown: (cause as { code?: string }).code !== "CALL_EXCEPTION" })),
              registry ? registry.isRegistered(collection.trim()).then(Boolean).catch(() => null) : Promise.resolve(null),
              registry ? registry.isActive(collection.trim()).then(Boolean).catch(() => null) : Promise.resolve(null),
              market.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
              market.activeListing(collection.trim(), id).then((value: bigint) => BigInt(value)).catch(() => null),
              nft.getApproved(id).then(String).catch(() => null),
              account ? nft.isApprovedForAll(account, config.marketplace).then(Boolean).catch(() => null) : Promise.resolve(null),
              priceWei && priceWei > BigInt(0)
                ? nft.royaltyInfo(id, priceWei).catch(() => null)
                : Promise.resolve(null),
              nft.supportsInterface(ERC2981_INTERFACE_ID).then(Boolean).catch(() => null),
            ]);
          const owner = ownerResult.owner;
          let existingListingId: string | null = null;
          let existingSeller: string | null = null;
          let existingPriceWei: bigint | null = null;
          let duplicateUnknown = activeListing === null;
          if (activeListing !== null && activeListing > BigInt(0)) {
            const listingId = activeListing - BigInt(1);
            const row = await market.listings(listingId).catch(() => null);
            if (!row) duplicateUnknown = true;
            if (row && Boolean(row[4])) {
              existingListingId = listingId.toString();
              existingSeller = String(row[0]);
              existingPriceWei = BigInt(row[3]);
            }
          }
          if (!live) return;
          setPreview({
            key: previewKey,
            state: "ready",
            error: "",
            isErc721,
            collectionName: name,
            owner,
            registry: registered === null && active === null ? "unknown" : !registered ? "unregistered" : active ? "active" : "inactive",
            existingListingId,
            existingSeller,
            existingPriceWei,
            feeBps,
            royaltyReceiver: royalty ? String(royalty[0]) : null,
            royaltyWei: royalty ? BigInt(royalty[1]) : null,
            approved: approvedTo === null && approvedAll === null
              ? null
              : Boolean(approvedAll) || (approvedTo !== null && approvedTo.toLowerCase() === config.marketplace.toLowerCase()),
            ownerUnknown: ownerResult.unknown,
            duplicateUnknown,
            supportsRoyalty,
          });
        } catch (error) {
          if (!live) return;
          setPreview({
            key: previewKey, state: "error",
            error: error instanceof Error ? error.message : "Could not read this token from Base.",
            isErc721: null, collectionName: "", owner: null, registry: "unknown",
            existingListingId: null, existingSeller: null, existingPriceWei: null,
            feeBps: null, royaltyReceiver: null, royaltyWei: null, approved: null,
            ownerUnknown: false, duplicateUnknown: false, supportsRoyalty: null,
          });
        }
      })();
    }, 450);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // previewKey captures every input this read depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, collectionValid, tokenValid]);

  // Deployed V1 caps royalty at the gross price, then
  // seller = price - royalty - fee underflows (buy reverts) when
  // royalty > price - fee. Preview and block exactly that case.
  const royaltyRawWei = currentPreview?.supportsRoyalty === false
    ? BigInt(0)
    : currentPreview?.royaltyReceiver?.toLowerCase() === ZERO
      ? BigInt(0)
      : currentPreview?.royaltyWei ?? null;
  const saleMath = priceWei !== null && currentPreview?.feeBps != null && royaltyRawWei !== null
    ? v1SaleBreakdown(priceWei, currentPreview.feeBps, royaltyRawWei)
    : null;
  const feeWei = saleMath?.feeWei ?? (priceWei !== null && currentPreview?.feeBps != null
    ? (priceWei * currentPreview.feeBps) / BigInt(10_000)
    : null);
  const royaltyWei = saleMath?.royaltyWei ?? royaltyRawWei;
  const netWei = saleMath ? saleMath.sellerWei : null;
  const royaltyBlocksSale = saleMath?.wouldRevert ?? false;
  const blockedReason = !currentPreview || currentPreview.state !== "ready"
    ? "Wait for the onchain preview to finish reading this token from Base before listing."
    : currentPreview.isErc721 === null
      ? "Whether this contract is ERC-721 could not be read from Base (unknown), so listing is blocked until that check succeeds. Re-check below."
      : currentPreview.feeBps === null
        ? "The marketplace fee could not be read from Base (unknown), so your exact net cannot be shown. Listing is blocked — re-check below."
        : currentPreview.supportsRoyalty === null
          ? "Whether this collection supports EIP-2981 royalties could not be read (unknown), so your exact net cannot be shown. Listing is blocked — re-check below."
          : priceWei !== null && priceWei > BigInt(0) && currentPreview.supportsRoyalty && currentPreview.royaltyWei === null
            ? "The creator royalty at this price could not be read from Base (unknown), so your exact net cannot be shown. Listing is blocked — re-check below."
            : currentPreview.approved === null
              ? "The current marketplace approval could not be read from Base (unknown). Listing is blocked — re-check below."
              : currentPreview.registry === "unknown"
                ? "Registry status could not be read from Base (unknown), so listing is blocked until that check succeeds. Re-check below."
                : currentPreview.isErc721 === false
      ? "This contract does not report the ERC-721 interface (supportsInterface 0x80ac58cd), so it cannot be listed here."
      : currentPreview.owner === null && currentPreview.ownerUnknown
        ? "The token owner could not be read from Base right now — that is unknown, not proof the token does not exist. Retry in a moment before listing."
        : currentPreview.owner === null
        ? "That token could not be found on this contract (ownerOf reverted). Check the collection address and token ID."
        : currentPreview.duplicateUnknown
          ? "Whether this token already has an active listing could not be read from Base, so listing is blocked until that check succeeds. Retry in a moment."
          : royaltyBlocksSale
            ? "This listing could never settle: the creator royalty at this price exceeds the price minus the marketplace fee, so a purchase on the deployed marketplace would revert. Raise the price or lower the collection royalty first."
        : account && currentPreview.owner.toLowerCase() !== account.toLowerCase()
          ? "This wallet does not own that token (owner is " + short(currentPreview.owner) + ")."
          : currentPreview.registry === "unregistered"
            ? "This collection is not registered in the PLUCO registry, and the marketplace contract rejects listings for unregistered collections. Register it in Creator Studio first."
            : currentPreview.registry === "inactive"
              ? "This collection is delisted in the PLUCO registry, and the marketplace contract rejects new listings while delisted. Relist it in Creator Studio first."
              : currentPreview.existingListingId !== null
                ? "This token already has an active PLUCO listing" +
                  (currentPreview.existingPriceWei !== null ? " at " + formatEther(currentPreview.existingPriceWei) + " ETH" : "") +
                  (currentPreview.existingSeller && account && currentPreview.existingSeller.toLowerCase() === account.toLowerCase()
                    ? " from your wallet. Update its price or cancel it from the item page instead of listing twice."
                    : ". Listing again is blocked until that listing is cancelled or sold.")
                : null;

  async function list() {
    if (inFlight.current) return;
    if (unknownOutcome !== null) { setStatus("A previous transaction was submitted, outcome unknown — check BaseScan and unlock below before listing again."); return; }
    setTxHash("");
    setListedItem(null);
    if (!account || !provider) { setStatus("Connect a wallet first."); return; }
    if (!collectionValid) { setStatus("Enter a valid collection contract address."); return; }
    if (!tokenValid) { setStatus("Enter a valid token ID."); return; }
    if (priceWei === null || priceWei <= BigInt(0)) { setStatus("Enter a valid ETH price greater than zero."); return; }
    if (!currentPreview || currentPreview.state !== "ready") { setStatus("Wait for the onchain preview to finish before listing."); return; }
    if (blockedReason) { setStatus(blockedReason); return; }
    inFlight.current = true;
    setBusy(true);
    setStatus("");
    let approvalConfirmed = false;
    let alreadyApproved = false;
    let sentHash = "";
    try {
      const config = await loadChainConfig();
      if (!config.marketplace || config.chainId !== BASE_MAINNET) throw new Error("Marketplace is not correctly configured for Base.");
      await switchChain(BASE_MAINNET);
      const browser = new BrowserProvider(provider as never);
      const signer = await browser.getSigner();
      const assertNow = async () => {
        const [network, address] = await Promise.all([browser.getNetwork(), signer.getAddress()]);
        assertBaseAndAccount(network.chainId, address, account);
      };
      await assertNow();
      const nft = new Contract(collection.trim(), ERC721, signer);
      const market = new Contract(config.marketplace, MARKET, signer);
      const id = BigInt(tokenId.trim());
      // Re-verify at signing time; the preview may be stale.
      const [isErc721, owner, active, existing] = await Promise.all([
        nft.supportsInterface(ERC721_INTERFACE_ID).catch(() => null),
        nft.ownerOf(id),
        config.registry
          ? new Contract(config.registry, REGISTRY, signer).isActive(collection.trim()).catch(() => null)
          : Promise.resolve(null),
        market.activeListing(collection.trim(), id).catch(() => null),
      ]);
      if (isErc721 === null) throw new Error("Whether this contract is ERC-721 could not be read from Base (unknown), so listing is blocked. Retry in a moment.");
      if (isErc721 === false) throw new Error("This contract does not report the ERC-721 interface, so it cannot be listed.");
      if (String(owner).toLowerCase() !== account.toLowerCase()) throw new Error("This wallet does not own that token.");
      if (config.registry && active === null) throw new Error("Registry status could not be read from Base (unknown), so listing is blocked until that check succeeds. Retry in a moment.");
      if (active === false) throw new Error("This collection is not active in the PLUCO registry (unregistered or delisted), so the marketplace would reject the listing. Register or relist it in Creator Studio first.");
      if (existing === null) {
        throw new Error("Whether this token already has an active listing could not be read from Base, so listing is blocked until that check succeeds. Retry in a moment.");
      }
      if (BigInt(existing) > BigInt(0)) {
        const row = await market.listings(BigInt(existing) - BigInt(1)).catch(() => null);
        if (!row) throw new Error("The existing listing for this token could not be read from Base, so listing is blocked until that check succeeds.");
        if (Boolean(row[4])) throw new Error("This token already has an active listing. Update or cancel it from the item page instead of listing twice.");
      }
      // V1 royalty check at signing time (ERC-2981 only when supported).
      const [feeNow, supportsRoyaltyNow] = await Promise.all([
        market.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
        nft.supportsInterface(ERC2981_INTERFACE_ID).then(Boolean).catch(() => null),
      ]);
      if (feeNow === null) throw new Error("The marketplace fee could not be re-read from Base (unknown), so the exact net cannot be verified. Listing blocked — retry in a moment.");
      if (supportsRoyaltyNow === null) throw new Error("Whether this collection supports EIP-2981 royalties could not be re-read (unknown). Listing blocked — retry in a moment.");
      if (supportsRoyaltyNow) {
        const royaltyNow = await nft.royaltyInfo(id, priceWei).catch(() => null);
        if (!royaltyNow) throw new Error("The creator royalty could not be re-read from Base (unknown). Listing blocked — retry in a moment.");
        if (String(royaltyNow[0]).toLowerCase() !== ZERO) {
          const math = v1SaleBreakdown(priceWei, feeNow, BigInt(royaltyNow[1]));
          if (math.wouldRevert) {
            throw new Error("This listing could never settle: the creator royalty at this price exceeds the price minus the marketplace fee, so a purchase would revert. Raise the price or lower the royalty first.");
          }
        }
      }
      const [approvedToNow, approvedAllNow] = await Promise.all([
        nft.getApproved(id).then(String).catch(() => null),
        nft.isApprovedForAll(account, config.marketplace).then(Boolean).catch(() => null),
      ]);
      if (approvedToNow === null || approvedAllNow === null) {
        throw new Error("The current marketplace approval could not be read from Base (unknown), so listing is blocked. Retry in a moment.");
      }
      alreadyApproved = approvedAllNow || approvedToNow.toLowerCase() === config.marketplace.toLowerCase();
      approvalConfirmed = alreadyApproved;
      if (!alreadyApproved) {
        setStatus("Simulating approval…");
        await nft.approve.staticCall(config.marketplace, id);
        await assertNow();
        setStatus("Approve the marketplace in your wallet. This approval is for this token only and stays in place until the token moves or you revoke it — including after a cancelled listing.");
        const approval = await nft.approve(config.marketplace, id);
        sentHash = approval.hash;
        setTxHash(approval.hash);
        setStatus("Approval submitted. Waiting for Base confirmation…");
        const approvalReceipt = await waitForReceipt(approval, "Approval");
        if (!approvalReceipt || approvalReceipt.status !== 1) throw new Error("Approval transaction was not confirmed successfully.");
        approvalConfirmed = true;
      } else {
        setStatus("Marketplace already approved for this token; no new approval needed.");
      }
      setStatus("Simulating listing…");
      await market.list.staticCall(collection.trim(), id, priceWei);
      await assertNow();
      setStatus("Confirm listing in your wallet for exactly " + formatEther(priceWei) + " ETH…");
      const tx = await market.list(collection.trim(), id, priceWei);
      sentHash = tx.hash;
      setTxHash(tx.hash);
      setStatus("Listing transaction submitted. Waiting for Base confirmation…");
      const listingReceipt = await waitForReceipt(tx, "Listing");
      if (!listingReceipt || listingReceipt.status !== 1) throw new Error("Listing transaction was not confirmed successfully.");
      let listingId = "";
      try {
        const iface = new Interface(MARKET);
        for (const log of listingReceipt.logs ?? []) {
          if (log.address.toLowerCase() !== config.marketplace.toLowerCase()) continue;
          const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
          if (parsed?.name === "Listed") listingId = BigInt(parsed.args[0]).toString();
        }
      } catch { /* item link below does not need the listing id */ }
      invalidateCatalog();
      setPreviewNonce((value) => value + 1);
      setListedItem({ collection: collection.trim(), tokenId: tokenId.trim(), listingId });
      setStatus("Listing confirmed on Base" + (listingId ? " (listing #" + listingId + ")" : "") + ".");
    } catch (err) {
      const classified = classifyTxError(err, "Listing failed. Check BaseScan before retrying.");
      if (classified.kind === "receipt-timeout") setUnknownOutcome(classified.txHash ?? sentHash);
      const base = classified.message;
      // Refresh the approval preview so it reflects whatever did confirm,
      // and remind that a confirmed approval persists without a listing.
      setPreviewNonce((value) => value + 1);
      setStatus(base + (approvalConfirmed && !alreadyApproved
        ? " Note: the marketplace approval for this token did confirm and remains in place even though the listing did not complete — retrying will not need a new approval, and you can revoke it from the item page after cancelling or if you decide not to list."
        : ""));
    } finally { inFlight.current = false; setBusy(false); }
  }

  const inputClass = "focus-ring mt-2 w-full border border-line bg-transparent p-3 font-mono text-sm text-paper disabled:opacity-50";

  return (
    <main>
      <PageHero eyebrow="Sell" title="List a piece." body="Keep custody of your NFT. Approve and list it on the PLUCO marketplace on Base." />
      <section className="wrap grid gap-12 py-16 lg:grid-cols-[.8fr_1.2fr]">
        <div>
          <p className="eyebrow">Non-custodial</p>
          <h2 className="mt-4 text-[26px] leading-[1.15]">List from your wallet.</h2>
          <p className="mt-5 max-w-[320px] text-[13px] leading-6 text-mute">
            Your NFT stays in your wallet until the sale. The marketplace fee and any EIP-2981
            royalty are read from Base and previewed before you sign. Listing is not guaranteed
            until confirmed onchain.
          </p>
          <div className="mt-8"><Button href="/marketplace">Go to marketplace</Button></div>
        </div>
        <div className="border border-line bg-surface p-6 sm:p-8">
          {!account ? (
            <div className="mb-6">
              <p className="mb-3 flex items-center gap-2 text-sm text-body">
                <Tag size={14} aria-hidden="true" /> Connect the wallet that owns the piece to list it.
              </p>
              <WalletButtons />
            </div>
          ) : (
            <p className="mb-6 break-all font-mono text-[12px] text-mute">Listing from {account}</p>
          )}
          <form onSubmit={(event) => { event.preventDefault(); void list(); }}>
            <fieldset disabled={busy} className="min-w-0">
              <label htmlFor="sell-collection" className="block text-xs text-mute">Collection contract address</label>
              <input
                id="sell-collection"
                value={collection}
                onChange={(e) => setCollection(e.target.value)}
                placeholder="0x…"
                spellCheck={false}
                required
                className={inputClass}
              />
              <label htmlFor="sell-token" className="mt-5 block text-xs text-mute">Token ID</label>
              <input
                id="sell-token"
                value={tokenId}
                onChange={(e) => setTokenId(e.target.value)}
                inputMode="numeric"
                placeholder="1"
                required
                className={inputClass}
              />
              <label htmlFor="sell-price" className="mt-5 block text-xs text-mute">Listing price (ETH)</label>
              <input
                id="sell-price"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                inputMode="decimal"
                placeholder="0.01"
                required
                className={inputClass}
              />
            </fieldset>

            {collectionValid && tokenValid ? (
              <div className="mt-5 border border-line bg-ink/40 p-4 text-[12px] leading-6" aria-live="polite">
                {currentPreview === null || currentPreview.state === "loading" ? (
                  <p className="flex items-center gap-2 text-mute"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Checking this token on Base…</p>
                ) : currentPreview.state === "error" ? (
                  <p role="alert" className="text-gold">Could not verify this token: {currentPreview.error}</p>
                ) : (
                  <>
                    <p className="text-body">
                      {currentPreview.collectionName || short(collection.trim())} #{tokenId.trim()}
                      {" · "}{currentPreview.isErc721 === true ? "ERC-721 verified" : currentPreview.isErc721 === false ? "not ERC-721" : "ERC-721 status unknown"}
                      {" · "}owner {currentPreview.owner ? short(currentPreview.owner) : "unknown"}
                      {" · "}registry {currentPreview.registry}
                    </p>
                    {blockedReason ? (
                      <p role="alert" className="mt-2 flex items-start gap-1.5 text-gold">
                        <TriangleAlert size={13} aria-hidden="true" className="mt-1 shrink-0" />{blockedReason}
                      </p>
                    ) : null}
                    {blockedReason ? (
                      <button type="button" disabled={busy} onClick={() => setPreviewNonce((value) => value + 1)} className="mt-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">Re-check on Base</button>
                    ) : null}
                    {priceWei !== null && priceWei > BigInt(0) ? (
                      <dl className="mt-3 space-y-1 border-t border-line pt-3">
                        <div className="flex justify-between gap-3"><dt className="text-faint">Listing price</dt><dd className="num text-paper">{formatEther(priceWei)} ETH</dd></div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-faint">Marketplace fee{currentPreview.feeBps !== null ? " (" + Number(currentPreview.feeBps) / 100 + "%)" : ""}</dt>
                          <dd className="num text-paper">{feeWei === null ? "— unknown" : "−" + formatEther(feeWei) + " ETH"}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-faint">Creator royalty (EIP-2981){currentPreview.royaltyReceiver && currentPreview.royaltyReceiver.toLowerCase() !== ZERO ? " to " + short(currentPreview.royaltyReceiver) : ""}</dt>
                          <dd className="num text-paper">{royaltyWei === null ? "— unknown" : "−" + formatEther(royaltyWei) + " ETH"}</dd>
                        </div>
                        <div className="flex justify-between gap-3 border-t border-line pt-1.5">
                          <dt className="font-medium text-paper">You receive if sold at this price</dt>
                          <dd className="num font-semibold text-paper">{royaltyBlocksSale ? "— sale would revert" : netWei === null ? "— unknown" : formatEther(netWei) + " ETH"}</dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="mt-2 text-faint">Enter a price to preview the marketplace fee, royalty and your net proceeds.</p>
                    )}
                    <p className="mt-3 text-[11px] leading-5 text-faint">
                      {currentPreview.approved
                        ? "The marketplace is already approved for this token, so only the listing transaction is needed."
                        : "Listing first approves the marketplace for this token only. That approval persists until the token transfers or you revoke it — it does not end when a listing is cancelled; after cancelling, the item page offers a one-click revoke."}
                    </p>
                  </>
                )}
              </div>
            ) : null}

            <button type="submit" disabled={busy || !account || Boolean(blockedReason) || unknownOutcome !== null || !currentPreview || currentPreview.state !== "ready"} className="btn mt-6 w-full disabled:opacity-50">
              {busy
                ? <><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Processing…</>
                : <><Store size={14} aria-hidden="true" /> Approve and list</>}
            </button>
            {!account ? <p className="mt-2 text-xs text-faint">Connect a wallet above before listing.</p> : null}
            {collectionValid && tokenValid && (!currentPreview || currentPreview.state !== "ready") ? <p className="mt-2 text-xs text-faint">Listing unlocks when the onchain preview finishes reading.</p> : null}
            {unknownOutcome !== null ? (
              <p role="alert" className="mt-2 break-all text-xs leading-5 text-gold">
                Transaction submitted, outcome unknown — check BaseScan before retrying. Listing stays locked until you confirm you checked.
                {unknownOutcome ? <a href={"https://basescan.org/tx/" + unknownOutcome} target="_blank" rel="noreferrer" className="ml-1 underline">View transaction</a> : null}
                <button type="button" onClick={() => setUnknownOutcome(null)} className="ml-2 inline-flex min-h-11 items-center rounded-full border border-line px-3.5 text-[11px] text-paper">I checked BaseScan — unlock</button>
              </p>
            ) : null}
          </form>
          {status ? (
            <p role="status" className="mt-4 break-all text-sm text-mute">
              {status}
              {txHash ? (
                <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="link-underline ml-2 inline-flex items-center gap-1">
                  BaseScan <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : null}
            </p>
          ) : null}
          {listedItem ? (
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
              <Link className="link-underline text-paper" href={"/items/" + encodeURIComponent(listedItem.collection.toLowerCase() + ":" + listedItem.tokenId) + "/"}>
                View your listed item
              </Link>
              <Link className="link-underline text-body" href="/marketplace">View in marketplace</Link>
            </div>
          ) : null}
          {account && walletError ? <p role="alert" className="mt-3 text-sm text-gold">{walletError}</p> : null}
        </div>
      </section>
    </main>
  );
}
