"use client";

import Link from "next/link";
import { formatEther } from "ethers";
import { MarketItem } from "@/lib/market/types";
import { ShoppingCart, Tag, X } from "lucide-react";

/**
 * Basket of selected listings. The marketplace sells one listing per
 * transaction and there is no batched/sequential buy here, so this is
 * labelled a basket — it totals exact wei prices and links each item page
 * where the purchase actually happens. Gas is excluded.
 */
export function SweepTray({ items, account, onClear, onRemove }: { items: MarketItem[]; account?: string | null; onClear: () => void; onRemove: (id: string) => void }) {
  if (!items.length) return null;

  const ownCount = account ? items.filter((item) => item.seller?.toLowerCase() === account.toLowerCase()).length : 0;
  const priced = items.filter((item) => item.priceWei !== null);
  const totalWei = priced.reduce((sum, item) => sum + BigInt(item.priceWei as string), 0n);
  const averageWei = priced.length ? totalWei / BigInt(priced.length) : 0n;
  const eth = (wei: bigint) => {
    const text = formatEther(wei);
    return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-4">
      <div className="pointer-events-auto mx-auto max-w-[900px] border border-line-strong bg-ink/95 px-4 py-3 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[.16em] text-faint">
              <ShoppingCart size={14} aria-hidden="true" />Basket · {items.length} selected
            </p>
            <p className="num flex items-center gap-1.5 text-[13px] text-paper">
              <Tag size={14} aria-hidden="true" className="text-faint" />
              {priced.length ? <>{eth(totalWei)} ETH total<span className="ml-2 text-faint">· avg ≈{eth(averageWei)} ETH (approximate, integer-divided)</span></> : "No priced listings selected"}
            </p>
            <p className="mt-0.5 text-[10.5px] leading-4 text-faint">
              Total is the exact sum of listing prices; gas excluded. One listing per transaction — buy from each item page.
              {priced.length < items.length ? " Unpriced items are not in the total." : ""}
              {ownCount ? " " + ownCount + " selected item(s) are your own listing(s) — you cannot buy those from yourself." : ""}
            </p>
          </div>
          <button type="button" onClick={onClear} className="focus-ring ml-auto flex items-center gap-1.5 border border-line px-2.5 py-2 text-[11.5px] text-body hover:text-paper">
            <X size={14} aria-hidden="true" /> Clear basket
          </button>
        </div>

        <ul className="mt-3 grid max-h-[180px] gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 border border-line bg-surface px-2 py-1.5">
              <span className="h-8 w-8 shrink-0 overflow-hidden border border-line-strong bg-surface-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- marketplace art comes from arbitrary gateways */}
                {item.image ? <img src={item.image} alt="" aria-hidden="true" className="h-full w-full object-cover" /> : <span aria-hidden="true" className="grid h-full place-items-center text-[9px] text-faint">#{item.tokenId}</span>}
              </span>
              <Link href={"/items/" + encodeURIComponent(item.id) + "/"} className="focus-ring min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium text-paper">{item.name}</span>
                <span className="num block truncate text-[11px] text-faint">
                  {item.collectionName} · {item.priceWei === null ? "not priced" : eth(BigInt(item.priceWei)) + " ETH"}{account && item.seller?.toLowerCase() === account.toLowerCase() ? " · your listing" : ""}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                aria-label={"Remove " + item.name + " from basket"}
                className="touch-target focus-ring grid h-7 w-7 shrink-0 place-items-center border border-line text-mute hover:text-paper"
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
