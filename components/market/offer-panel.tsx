"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserProvider, Contract, formatEther, parseEther } from "ethers";
import { formatEth } from "@/lib/market/format";
import { Check, Clock, ExternalLink, HandCoins, History, Loader2, RefreshCw, TriangleAlert, Wallet, X } from "lucide-react";
import { useWallet } from "@/components/account/wallet-provider";
import { BASE_MAINNET, loadChainConfig } from "@/lib/chain-config";
import { getBaseProvider, waitForReceipt } from "@/lib/rpc";
import { OFFER_SCAN_NOTE } from "@/lib/market/collection-chain";
import { v1SaleBreakdown } from "@/lib/market/sale-math";

const ABI = [
  "function getOfferCount(address collection,uint256 tokenId) view returns(uint256)",
  "function getOffers(address collection,uint256 tokenId,uint256 offset,uint256 limit) view returns(uint256[])",
  "function offers(uint256 offerId) view returns(address bidder,address collection,uint256 tokenId,uint256 amount,uint64 expiresAt,bool active)",
  "function credits(address account) view returns(uint256)",
  "function feeBps() view returns(uint96)",
  "function withdraw()",
  "function makeOffer(address collection,uint256 tokenId,uint64 expiresAt) payable returns(uint256)",
  "function cancelOffer(uint256 offerId)",
  "function expireOffer(uint256 offerId)",
  "function acceptOffer(uint256 offerId)",
];
const NFT_ABI = [
  "function ownerOf(uint256 tokenId) view returns(address)",
  "function getApproved(uint256 tokenId) view returns(address)",
  "function isApprovedForAll(address owner,address operator) view returns(bool)",
  "function approve(address to,uint256 tokenId)",
  "function royaltyInfo(uint256 tokenId,uint256 salePrice) view returns(address receiver,uint256 amount)",
];

type OfferRow = {
  id: bigint;
  bidder: string;
  amount: bigint;
  expiresAt: bigint;
  active: boolean;
};

type CreditBalance = { address: string; balance: bigint | null; legacy: boolean };

export function OfferPanel({ collection, tokenId }: { collection: string; tokenId: number }) {
  const { account, provider, switchChain } = useWallet();
  // null = not read yet (loading), distinct from false = offers disabled.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [amount, setAmount] = useState("");
  const [rows, setRows] = useState<OfferRow[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const [feeBps, setFeeBps] = useState<bigint | null>(null);
  const [creditBalances, setCreditBalances] = useState<CreditBalance[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [clock, setClock] = useState(0);
  const identity = collection.toLowerCase() + ":" + tokenId + ":" + (account?.toLowerCase() ?? "");
  const lastIdentity = useRef(identity);

  useEffect(() => {
    const sync = window.setTimeout(() => setClock(Date.now()), 0);
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => {
      window.clearTimeout(sync);
      window.clearInterval(timer);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (lastIdentity.current !== identity) {
      // Item or account changed: never show the previous item/account's data.
      lastIdentity.current = identity;
      setRows([]);
      setOwner(null);
      setCreditBalances([]);
      setStatus("");
      setTxHash("");
    }
    setLoading(true);
    try {
      const config = await loadChainConfig();
      setEnabled(config.marketplaceOffersEnabled === true);
      const readProvider = getBaseProvider();
      const read = new Contract(config.marketplace, ABI, readProvider);
      const nft = new Contract(collection, NFT_ABI, readProvider);
      const creditAddresses = [...new Set([config.marketplace, config.legacyMarketplace].filter(Boolean))] as string[];
      const [balances, currentOwner, currentFee] = await Promise.all([
        Promise.all(creditAddresses.map(async (address): Promise<CreditBalance> => ({
          address,
          // A failed credit read is unknown (—), never zero.
          balance: account
            ? await new Contract(address, ABI, readProvider).credits(account)
                .then((value: bigint) => BigInt(value))
                .catch(() => null)
            : BigInt(0),
          legacy: Boolean(config.legacyMarketplace && address.toLowerCase() === config.legacyMarketplace.toLowerCase()),
        }))),
        nft.ownerOf(BigInt(tokenId)).then(String).catch(() => null),
        read.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
      ]);
      setCreditBalances(balances);
      setOwner(currentOwner);
      setFeeBps(currentFee);
      if (config.marketplaceOffersEnabled !== true) {
        setRows([]);
        setLoadError("");
        return;
      }
      const total = BigInt(await read.getOfferCount(collection, BigInt(tokenId)));
      const offset = total > 50n ? total - 50n : 0n;
      const ids: bigint[] = await read.getOffers(collection, BigInt(tokenId), offset, 50);
      const values = await Promise.all(ids.map(async (id) => {
        const row = await read.offers(id);
        return {
          id,
          bidder: String(row[0]),
          amount: BigInt(row[3]),
          expiresAt: BigInt(row[4]),
          active: Boolean(row[5]),
        };
      }));
      const now = BigInt(Math.floor(Date.now() / 1000));
      setRows(values
        .filter((row) => row.active)
        .sort((a, b) => {
          const aExpired = a.expiresAt <= now;
          const bExpired = b.expiresAt <= now;
          if (aExpired !== bExpired) return aExpired ? 1 : -1;
          return a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0;
        }));
      setLoadError("");
    } catch (error) {
      // Surfaced, with stale rows kept but labelled — not silently swallowed.
      setLoadError(error instanceof Error ? error.message : "Offers could not be loaded from Base.");
    } finally {
      setLoading(false);
    }
  }, [collection, tokenId, account, identity]);

  useEffect(() => { queueMicrotask(() => { void refresh(); }); }, [refresh]);

  const isOwner = Boolean(account && owner && account.toLowerCase() === owner.toLowerCase());
  const ownerKnown = owner !== null;

  const act = useCallback(async (action: "make" | "cancel" | "expire" | "accept" | "withdraw", offerId?: bigint, settlementAddress?: string) => {
    if (!provider || !account) { setStatus("Connect a wallet to continue."); return; }
    setBusy(true); setStatus(""); setTxHash("");
    try {
      const config = await loadChainConfig();
      if ((action !== "withdraw" && !config.marketplaceOffersEnabled) || config.chainId !== BASE_MAINNET) {
        throw new Error("The unified onchain offer system is not enabled for this deployment.");
      }
      await switchChain(BASE_MAINNET);
      const wallet = new BrowserProvider(provider as never);
      const signer = await wallet.getSigner();
      if ((await signer.getAddress()).toLowerCase() !== account.toLowerCase()) {
        throw new Error("The wallet account changed. Reconnect and try again.");
      }
      const market = new Contract(action === "withdraw" && settlementAddress ? settlementAddress : config.marketplace, ABI, signer);
      let tx;
      if (action === "make") {
        let value: bigint;
        try {
          value = parseEther(amount.trim());
        } catch {
          throw new Error("Enter a valid ETH offer amount.");
        }
        if (value <= 0n) throw new Error("Enter an offer greater than zero.");
        const nft = new Contract(collection, NFT_ABI, signer);
        const currentOwner = String(await nft.ownerOf(BigInt(tokenId)));
        if (currentOwner.toLowerCase() === account.toLowerCase()) {
          throw new Error("You own this item, so you cannot make an offer on it yourself.");
        }
        const expiry = BigInt(Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60);
        await market.makeOffer.staticCall(collection, BigInt(tokenId), expiry, { value });
        tx = await market.makeOffer(collection, BigInt(tokenId), expiry, { value });
      } else if (action === "cancel") {
        await market.cancelOffer.staticCall(offerId);
        tx = await market.cancelOffer(offerId);
      } else if (action === "expire") {
        await market.expireOffer.staticCall(offerId);
        tx = await market.expireOffer(offerId);
      } else if (action === "withdraw") {
        await market.withdraw.staticCall();
        tx = await market.withdraw();
      } else {
        const nft = new Contract(collection, NFT_ABI, signer);
        const currentOwner = String(await nft.ownerOf(BigInt(tokenId)));
        if (currentOwner.toLowerCase() !== account.toLowerCase()) throw new Error("Only the current NFT owner can accept this offer.");
        const approved = String(await nft.getApproved(BigInt(tokenId)));
        const approvedAll = Boolean(await nft.isApprovedForAll(account, config.marketplace));
        if (approved.toLowerCase() !== config.marketplace.toLowerCase() && !approvedAll) {
          setStatus("Accepting first approves the marketplace for this token. That approval persists until the token transfers or you revoke it.");
          await nft.approve.staticCall(config.marketplace, BigInt(tokenId));
          const approval = await nft.approve(config.marketplace, BigInt(tokenId));
          setTxHash(approval.hash);
          setStatus("NFT approval submitted. Waiting for confirmation…");
          const approvalReceipt = await waitForReceipt(approval, "NFT approval");
          if (!approvalReceipt || approvalReceipt.status !== 1) throw new Error("NFT approval did not confirm.");
        }
        const offerRow = rows.find((row) => row.id === offerId);
        if (offerRow) {
          const [feeNow, royaltyNow] = await Promise.all([
            market.feeBps().then((value: bigint) => BigInt(value)).catch(() => null),
            nft.royaltyInfo(BigInt(tokenId), offerRow.amount).catch(() => null),
          ]);
          if (feeNow !== null && royaltyNow && String(royaltyNow[0]).toLowerCase() !== "0x0000000000000000000000000000000000000000") {
            if (v1SaleBreakdown(offerRow.amount, feeNow, BigInt(royaltyNow[1])).wouldRevert) {
              throw new Error("Accepting would revert: the creator royalty on this offer exceeds the amount minus the marketplace fee. Lower the royalty or decline this offer.");
            }
          }
        }
        await market.acceptOffer.staticCall(offerId);
        tx = await market.acceptOffer(offerId);
      }
      setTxHash(tx.hash);
      setStatus("Transaction submitted. Waiting for Base confirmation…");
      const receipt = await waitForReceipt(tx);
      if (!receipt || receipt.status !== 1) throw new Error("Transaction did not confirm successfully.");
      setStatus(action === "make" ? "Offer escrowed on Base." : action === "accept" ? "Offer accepted and NFT transferred." : action === "cancel" ? "Offer cancelled. Escrow is available to withdraw." : action === "expire" ? "Expired offer released. Escrow is available to withdraw." : "ETH credit withdrawn to your wallet.");
      if (action === "make") setAmount("");
      await refresh();
    } catch (error) {
      const code = (error as { code?: number }).code;
      setStatus(code === 4001 ? "Transaction cancelled in wallet." : error instanceof Error ? error.message : "Offer action failed.");
    } finally { setBusy(false); }
  }, [provider, account, amount, collection, tokenId, switchChain, refresh, rows]);

  const creditRows = account ? creditBalances.filter((entry) => entry.balance === null || entry.balance > 0n) : [];
  const creditsBlock = creditRows.length ? (
    <>
      {creditRows.map((entry) => (
        <div key={entry.address} className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] text-faint"><Wallet size={14} aria-hidden="true" />{entry.legacy ? "Previous marketplace balance" : "Marketplace balance"}</p>
            <p className="num text-[13px] text-paper">{entry.balance === null ? "— unknown (read failed)" : formatEth(Number(formatEther(entry.balance))) + " ETH"}</p>
          </div>
          <button type="button" onClick={() => void act("withdraw", undefined, entry.address)}
            disabled={busy || entry.balance === null || entry.balance <= 0n} className="btn-secondary text-[11px] disabled:opacity-40">
            <Wallet size={14} aria-hidden="true" />Withdraw ETH
          </button>
        </div>
      ))}
    </>
  ) : null;
  const statusBlock = status ? (
    <p role="status" className="mt-3 break-all text-[11px] leading-5 text-mute">
      {busy ? <Loader2 size={14} aria-hidden="true" className="mr-1 inline animate-spin" /> : null}
      {status}
      {txHash ? <a href={"https://basescan.org/tx/" + txHash} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 underline">View transaction<ExternalLink size={14} aria-hidden="true" /></a> : null}
    </p>
  ) : null;
  const loadErrorBlock = loadError ? (
    <div role="alert" className="mt-3 border border-line bg-ink/40 p-3 text-[12px] leading-5 text-gold">
      <p className="flex items-start gap-1.5"><TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>Offers could not be refreshed from Base: {loadError}{rows.length ? " The offers below may be stale." : ""}</span>
      </p>
      <button type="button" onClick={() => void refresh()} disabled={loading} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-paper disabled:opacity-50">
        <RefreshCw size={12} aria-hidden="true" className={loading ? "animate-spin" : ""} /> Retry
      </button>
    </div>
  ) : null;

  if (enabled === null) {
    return (
      <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4" aria-label="Onchain offers">
        <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.14em] text-faint"><HandCoins size={14} aria-hidden="true" />Onchain offers</p>
        {loadError ? loadErrorBlock : (
          <p role="status" className="mt-3 flex items-center gap-2 text-[12px] text-mute">
            <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Loading offers from Base…
          </p>
        )}
        {creditsBlock}
        {statusBlock}
      </section>
    );
  }

  if (!enabled) return (
    <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4">
      <p className="flex items-center gap-1.5 text-[11px] text-faint"><HandCoins size={14} aria-hidden="true" />Offers</p>
      <p className="mt-2 flex items-start gap-2 text-[12px] leading-5 text-mute"><Clock size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Onchain offers are not enabled for this deployment yet. No browser-local offers are represented as bids.</span></p>
      {loadErrorBlock}
      {creditsBlock}
      {statusBlock}
    </section>
  );

  const nowSeconds = BigInt(Math.floor(clock / 1000));
  const liveRows = rows.filter((row) => row.expiresAt > nowSeconds);
  const expiryDate = new Date((clock || 0) + 7 * 24 * 60 * 60 * 1000);

  return (
    <section id="make-offer" className="mt-4 scroll-mt-24 rounded-2xl border border-line bg-surface p-4" aria-label="Onchain offers">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.14em] text-faint"><HandCoins size={14} aria-hidden="true" />Onchain offers</p>
        <button type="button" onClick={() => void refresh()} disabled={busy || loading} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[11px] text-mute disabled:opacity-50">
          <RefreshCw size={14} aria-hidden="true" className={loading ? "animate-spin" : ""} />{loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {loadErrorBlock}
      {creditsBlock}
      {account ? (
        isOwner ? (
          <p className="mt-3 border border-line bg-ink/40 p-3 text-[12px] leading-5 text-mute">
            You own this item, so you cannot make an offer on it yourself. You can accept a live offer below;
            accepting may first ask you to approve the marketplace for this token (that approval persists until
            the token transfers or you revoke it), and the marketplace fee
            {feeBps !== null ? " (" + Number(feeBps) / 100 + "%)" : ""} plus any EIP-2981 royalty are deducted
            from the offer amount before the rest is credited to you.
          </p>
        ) : (
          <>
            <div className="mt-3 flex gap-2">
              <input value={amount} disabled={busy} onChange={(event) => setAmount(event.target.value)} inputMode="decimal"
                placeholder="Offer in ETH" aria-label="Offer amount in ETH"
                className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-ink px-3 py-2 text-[12px] text-paper disabled:opacity-50" />
              <button type="button" onClick={() => void act("make")} disabled={busy || !amount.trim()} className="btn-secondary text-[11px] disabled:opacity-40">
                {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <HandCoins size={14} aria-hidden="true" />}Make offer
              </button>
            </div>
            {rows.some((row) => account && row.bidder.toLowerCase() === account.toLowerCase() && row.expiresAt > nowSeconds) ? (
              <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-gold">
                <TriangleAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                You already have a live offer on this item. Making another escrows more ETH — cancel the existing
                offer first unless you intend to have two live offers.
              </p>
            ) : null}
            <p className="mt-2 text-[11px] leading-5 text-faint">
              Your ETH is escrowed by the marketplace contract until {expiryDate.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (7 days),
              unless the owner accepts sooner or you cancel. After expiry anyone can release the escrow back to
              your withdrawable balance. If accepted, the marketplace fee
              {feeBps !== null ? " (" + Number(feeBps) / 100 + "%)" : ""} and any EIP-2981 royalty come out of
              the seller’s proceeds, not on top of your offer. Gas is separate.
              {!ownerKnown ? " The current owner could not be read, so ownership is re-checked before signing." : ""}
            </p>
          </>
        )
      ) : <p className="mt-2 flex items-center gap-2 text-[12px] text-mute"><Wallet size={14} aria-hidden="true" />Connect a wallet to make or manage offers.</p>}
      <div className="mt-3 divide-y divide-line">
        {rows.map((row) => {
          const mine = account?.toLowerCase() === row.bidder.toLowerCase();
          const expired = row.expiresAt <= nowSeconds;
          return (
            <div key={row.id.toString()} className={"flex items-center justify-between gap-3 py-3 " + (expired ? "opacity-60" : "")}>
              <div className="min-w-0">
                <p className="num text-[13px] text-paper">
                  {formatEth(Number(formatEther(row.amount)))} ETH
                  {expired ? <span className="ml-2 rounded-full border border-line px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-gold">Expired</span> : null}
                </p>
                <p className="flex items-center gap-1 truncate font-mono text-[10px] text-faint">
                  <Wallet size={14} aria-hidden="true" className="shrink-0" />{row.bidder.slice(0, 6)}…{row.bidder.slice(-4)}
                  {" · "}<Clock size={14} aria-hidden="true" className="shrink-0" />
                  {expired ? "expired " : "expires "}{new Date(Number(row.expiresAt) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </p>
              </div>
              {expired
                ? <button type="button" onClick={() => void act("expire", row.id)} disabled={busy || !account} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><History size={14} aria-hidden="true" />Release expired escrow</button>
                : mine
                  ? <button type="button" onClick={() => void act("cancel", row.id)} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><X size={14} aria-hidden="true" />Cancel</button>
                  : isOwner
                    ? <button type="button" onClick={() => void act("accept", row.id)} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[11px] text-paper disabled:opacity-50"><Check size={14} aria-hidden="true" />Accept</button>
                    : account
                      ? <span className="text-[10.5px] text-faint">Only the owner can accept</span>
                      : null}
            </div>
          );
        })}
        {rows.length ? <p className="py-2 text-[10.5px] leading-4 text-faint">{OFFER_SCAN_NOTE}</p> : null}
        {!rows.length && !loading && !loadError ? (
          <p className="flex items-center gap-2 py-3 text-[12px] text-mute"><HandCoins size={14} aria-hidden="true" />No active onchain offers for this item.</p>
        ) : null}
        {rows.length > 0 && liveRows.length === 0 ? (
          <p className="py-3 text-[12px] text-mute">No live offers — the offers above have expired and their escrow can be released.</p>
        ) : null}
        {loading && !rows.length ? (
          <p role="status" className="flex items-center gap-2 py-3 text-[12px] text-mute"><Loader2 size={13} aria-hidden="true" className="animate-spin" /> Loading offers…</p>
        ) : null}
      </div>
      {statusBlock}
    </section>
  );
}
