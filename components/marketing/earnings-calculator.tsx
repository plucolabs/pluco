"use client";

/**
 * Creator earnings calculator: what a resale actually pays each party.
 * The marketplace fee is read onchain (readMarketFee); until it loads — or
 * if the read fails — no split is shown rather than a guessed rate.
 */

import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { saleSplitTotals } from "@/lib/earnings";
import { formatEth } from "@/lib/market/format";

export function EarningsCalculator() {
  const [feePercent, setFeePercent] = useState<number | null>(null);
  const [feeFailed, setFeeFailed] = useState(false);
  const [price, setPrice] = useState("0.05");
  const [royalty, setRoyalty] = useState(7.5);
  const [sales, setSales] = useState("50");

  useEffect(() => {
    let live = true;
    void import("@/lib/onchain").then(({ readMarketFee }) => readMarketFee())
      .then((fee) => {
        if (!live) return;
        if (fee === null) setFeeFailed(true);
        else setFeePercent(fee);
      })
      .catch(() => {
        if (live) setFeeFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const totals =
    feePercent === null
      ? null
      : saleSplitTotals(Number(price), royalty, feePercent, Number(sales));

  return (
    <section className="section-pad border-t border-line">
      <div className="wrap grid gap-10 lg:grid-cols-2 lg:items-center">
        <div>
          <p className="eyebrow">Creator earnings</p>
          <h2 className="mt-4 text-balance text-[28px] leading-[1.05] sm:text-[38px]">
            See exactly what a sale pays you.
          </h2>
          <p className="mt-4 max-w-[460px] text-[14px] leading-7 text-mute">
            Launching and listing carry no PLUCO fee — only Base gas. When a piece
            resells here, your royalty (you set it, up to 20%) is credited to you
            onchain in the same transaction. The marketplace fee below is read
            live from the contract, not typed into this page; the exact rate is in the Terms.
          </p>
          <ul className="mt-6 grid gap-2 text-[13px] leading-6 text-mute">
            <li>Launch a collection — <span className="text-paper">no PLUCO fee</span>, gas only</li>
            <li>List a piece — <span className="text-paper">no PLUCO fee</span>, gas only</li>
            <li>Already have an ERC-721 on Base? <span className="text-paper">Register it in Studio</span> and sell here without redeploying</li>
          </ul>
        </div>
        <div className="card p-6">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-paper">
            <Calculator size={15} aria-hidden="true" /> Resale earnings calculator
          </p>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="text-[11px] text-faint">Sale price (ETH)</span>
              <input
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                inputMode="decimal"
                className="focus-ring num mt-1.5 h-11 w-full rounded-lg border border-line bg-ink px-3 text-[14px] text-paper"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-faint">Your royalty: {royalty}%</span>
              <input
                type="range"
                min={0}
                max={20}
                step={0.5}
                value={royalty}
                onChange={(event) => setRoyalty(Number(event.target.value))}
                aria-label="Royalty percent"
                className="mt-1.5 h-11 w-full accent-white"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-faint">Resales</span>
              <input
                value={sales}
                onChange={(event) => setSales(event.target.value)}
                inputMode="numeric"
                className="focus-ring num mt-1.5 h-11 w-full rounded-lg border border-line bg-ink px-3 text-[14px] text-paper"
              />
            </label>
          </div>
          {feeFailed ? (
            <p role="status" className="mt-5 text-[13px] leading-6 text-mute">
              The marketplace fee could not be read from Base right now, so no
              split is shown — a guessed rate would be a fake number. Retry in
              a moment.
            </p>
          ) : feePercent === null ? (
            <p role="status" className="mt-5 text-[13px] text-mute">Reading the marketplace fee from Base…</p>
          ) : totals === null ? (
            <p role="status" className="mt-5 text-[13px] leading-6 text-mute">
              Enter a sale price above 0 ETH and a whole number of resales.
            </p>
          ) : (
            <dl className="mt-5 divide-y divide-line border-y border-line text-[13px]">
              <div className="flex justify-between py-2.5">
                <dt className="text-mute">Total resale volume</dt>
                <dd className="num font-semibold text-paper">{formatEth(totals.priceEth)} ETH</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-mute">Your royalties ({royalty}%)</dt>
                <dd className="num font-semibold text-paper">{formatEth(totals.royaltyEth)} ETH</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-mute">Marketplace fee (read onchain)</dt>
                <dd className="num text-body">{formatEth(totals.feeEth)} ETH</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-mute">Sellers keep</dt>
                <dd className="num text-body">{formatEth(totals.sellerEth)} ETH</dd>
              </div>
            </dl>
          )}
          <p className="mt-3 text-[11px] leading-5 text-faint">
            Estimate only — actual splits use exact onchain wei math, and other
            marketplaces may not honour EIP-2981 royalties.
          </p>
        </div>
      </div>
    </section>
  );
}
