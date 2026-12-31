"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatEther } from "ethers";
import { MarketItem } from "@/lib/market/types";
import { readActiveListingForToken } from "@/lib/onchain";
import { formatPaymentAmount } from "@/lib/contracts";
import { Loader2, RefreshCw, ShoppingCart, Tag, TriangleAlert, X } from "lucide-react";
import { GatewayImg } from "@/components/ui/gateway-img";

/**
 * Basket of selected listings. The marketplace sells one listing per
 * transaction and there is no batched/sequential buy here, so this is
 * labelled a basket — it totals exact wei prices and links each item page
 * where the purchase actually happens. Gas is excluded.
 */
type Revalidation = {
  priceWei: string | null;
  priceAmount: string | null;
  paymentToken: string | null;
  listed: boolean;
  error: string | null;
};

/** Exact wei strings only: "" or garbage (stale cache, ERC-20 rows) is
 *  unpriced, never fed to BigInt() where "" throws and crashes the tray. */
function validWei(value: string | null | undefined): string | null {
  return value && /^\d+$/.test(value) ? value : null;
}

export function SweepTray({ items, account, onClear, onRemove }: { items: MarketItem[]; account?: string | null; onClear: () => void; onRemove: (id: string) => void }) {
  // Snapshot age: when the current selection (ids + shown prices) was
  // first painted. Totals are a snapshot until revalidated below.
  const signature = items.map((item) => item.id + "@" + (validWei(item.priceWei) ?? item.priceAmount ?? "none") + ":" + (item.paymentSymbol ?? "") + ":" + (item.listingId ?? "") + ":" + (item.listingMarketplace ?? "")).join(",");
  const [snapshot, setSnapshot] = useState<{ signature: string; at: number }>({ signature, at: 0 });
  const [now, setNow] = useState(0);
  if (snapshot.signature !== signature) setSnapshot({ signature, at: now });
  else if (snapshot.at === 0 && now > 0) setSnapshot({ signature, at: now });
  useEffect(() => {
    const sync = window.setTimeout(() => setNow(Date.now()), 0);
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => { window.clearTimeout(sync); window.clearInterval(timer); };
  }, []);
  const [revalidatedState, setRevalidated] = useState<{ signature: string; at: number; rows: Map<string, Revalidation> } | null>(null);
  // A revalidation is only valid for the exact selection it read: any
  // selection/price change invalidates it (stale rows never pose as a
  // revalidated total for the new basket).
  const revalidated = revalidatedState?.signature === signature ? revalidatedState : null;
  const [revalidating, setRevalidating] = useState(false);
  const [revalidateError, setRevalidateError] = useState("");

  if (!items.length) return null;

  const snapshotAgeSeconds = snapshot.at > 0 && now > 0 ? Math.max(0, Math.round((now - snapshot.at) / 1000)) : null;
  const ownCount = account ? items.filter((item) => item.seller?.toLowerCase() === account.toLowerCase()).length : 0;
  // Effective price per item: the revalidated onchain price once read,
  // otherwise the snapshot price. Sold/unlisted after revalidation drops
  // out of the total and is flagged on its row.
  const effectiveWei = (item: MarketItem): string | null => {
    const row = revalidated?.rows.get(item.id);
    return validWei(row && !row.error ? row.priceWei : item.priceWei);
  };
  const priced = items.filter((item) => effectiveWei(item) !== null);
  const totalWei = priced.reduce((sum, item) => sum + BigInt(effectiveWei(item) as string), 0n);

  async function revalidate() {
    if (revalidating) return;
    const forSignature = signature;
    setRevalidating(true);
    setRevalidateError("");
    try {
      const rows = new Map<string, Revalidation>();
      await Promise.all(items.map(async (item) => {
        const result = await readActiveListingForToken(item.collectionKey, BigInt(item.tokenId));
        rows.set(item.id, {
          priceWei: validWei(result.data?.priceWei),
          priceAmount: validWei(result.data?.priceAmount),
          paymentToken: result.data?.paymentToken ?? null,
          listed: Boolean(result.data),
          error: result.error,
        });
      }));
      setRevalidated({ signature: forSignature, at: Date.now(), rows });
      setNow(Date.now());
    } catch (cause) {
      setRevalidateError(cause instanceof Error ? cause.message : "Revalidation failed — totals remain the snapshot below.");
    } finally {
      setRevalidating(false);
    }
  }
  const averageWei = priced.length ? totalWei / BigInt(priced.length) : 0n;
  const eth = (wei: bigint) => formatEther(wei);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="pointer-events-auto mx-auto max-h-[calc(100dvh-1.5rem)] max-w-[900px] overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-ink/95 px-4 py-3 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.16em] text-faint">
              <ShoppingCart size={14} aria-hidden="true" />Basket · {items.length} selected
            </p>
            <p className="num flex flex-wrap items-center gap-x-1.5 text-[13px] text-paper">
              <Tag size={14} aria-hidden="true" className="text-faint" />
              {priced.length ? <>{eth(totalWei)} ETH total<span className="ml-2 text-faint">· avg {eth(averageWei)} ETH (integer-divided, may truncate below 1 wei per item)</span></> : "No priced listings selected"}
            </p>
            <p className="mt-0.5 text-[10.5px] leading-4 text-faint">
              {revalidated
                ? "Total revalidated against Base " + Math.max(0, Math.round((now - revalidated.at) / 1000)) + "s ago; prices can still change before you buy."
                : "Snapshot total from the catalog read" + (snapshotAgeSeconds !== null ? " shown " + snapshotAgeSeconds + "s ago" : "") + " — not revalidated yet. Revalidate, or open each item page, which re-reads its listing before purchase."}
              {" "}Exact sum of listing prices; gas excluded. One listing per transaction — buy from each item page.
              {priced.length < items.length ? " Items without an ETH price (for example USDC listings) are not in the ETH total." : ""}
              {ownCount ? " " + ownCount + " selected item(s) are your own listing(s) — you cannot buy those from yourself." : ""}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" onClick={() => void revalidate()} disabled={revalidating} className="focus-ring flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 py-2 text-[11.5px] text-body hover:text-paper disabled:opacity-50">
              {revalidating ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <RefreshCw size={14} aria-hidden="true" />} Revalidate prices
            </button>
            <button type="button" onClick={onClear} className="focus-ring flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3.5 py-2 text-[11.5px] text-body hover:text-paper">
              <X size={14} aria-hidden="true" /> Clear basket
            </button>
          </div>
        </div>

        {revalidateError ? <p role="alert" className="mt-2 flex items-center gap-1.5 text-[11.5px] text-gold"><TriangleAlert size={14} aria-hidden="true" />{revalidateError}</p> : null}
        <ul className="mt-3 grid max-h-[180px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-2 py-1.5">
              <span className="h-8 w-8 shrink-0 overflow-hidden border border-line-strong bg-surface-2">
                {item.image ? <GatewayImg src={item.image} alt="" aria-hidden="true" className="h-full w-full object-cover" /> : <span aria-hidden="true" className="grid h-full place-items-center text-[9px] text-faint">#{item.tokenId}</span>}
              </span>
              <Link href={"/items/" + encodeURIComponent(item.id) + "/"} className="focus-ring min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium text-paper">{item.name}</span>
                <span className="num block truncate text-[11px] text-faint">
                  {item.collectionName} · {effectiveWei(item) !== null
                    ? eth(BigInt(effectiveWei(item) as string)) + " ETH"
                    : (() => {
                        const row = revalidated?.rows.get(item.id);
                        if (row && !row.error && row.listed && row.priceAmount) {
                          return formatPaymentAmount(BigInt(row.priceAmount), row.paymentToken) + " · not in ETH total";
                        }
                        if (row && !row.error && !row.listed) return "no longer listed";
                        if (item.priceAmount && validWei(item.priceAmount)) {
                          return formatPaymentAmount(BigInt(item.priceAmount), item.paymentToken) + " · not in ETH total";
                        }
                        return "not priced";
                      })()}
                  {revalidated?.rows.get(item.id)?.error ? " · revalidation unknown" : revalidated && effectiveWei(item) !== validWei(item.priceWei) && effectiveWei(item) !== null ? " · price changed since snapshot" : ""}
                  {account && item.seller?.toLowerCase() === account.toLowerCase() ? " · your listing" : ""}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                aria-label={"Remove " + item.name + " from basket"}
                className="focus-ring grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line text-mute hover:text-paper"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
