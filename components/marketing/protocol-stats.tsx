"use client";

import { useEffect, useState } from "react";
import { Layers, ListChecks, Percent } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";
import { readMarketFee } from "@/lib/onchain";

/**
 * Protocol counts from the same shared catalog read as every other live
 * section — no separate RPC calls, and no env-address dependency (the old
 * standalone eth_calls read empty NEXT_PUBLIC_* addresses and showed —).
 */
export function ProtocolStats() {
  const { catalog } = useCatalog();
  // Marketplace fee read from the contract (feeBps); null until read or on
  // error, rendered as a dash — never a hardcoded stand-in.
  const [feePercent, setFeePercent] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void readMarketFee()
      .then((fee) => { if (live) setFeePercent(fee); })
      .catch(() => { if (live) setFeePercent(null); });
    return () => { live = false; };
  }, []);
  const unknown = !catalog || (catalog.error !== null && catalog.registeredCollections === 0 && catalog.listingsCreated === 0);
  const collections = unknown ? null : catalog.registeredCollections;
  const listings = unknown ? null : catalog.listingsCreated;

  const value = (n: number | null) => (n === null ? "—" : n.toLocaleString());

  const items = [
    { value: value(collections), label: "Collections registered", icon: Layers },
    { value: value(listings), label: "Listings created", icon: ListChecks },
    {
      value: feePercent === null ? "—" : (Number.isInteger(feePercent) ? feePercent.toFixed(0) : feePercent.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")) + "%",
      label: "Marketplace fee on a sale, read onchain (contract cap 5%)",
      icon: Percent,
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
          <p className="num text-[34px] font-semibold leading-none tracking-[-0.04em] sm:text-[40px]">
            {item.value}
          </p>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] uppercase leading-5 tracking-[.18em] text-mute sm:justify-center">
            <item.icon size={14} aria-hidden="true" className="shrink-0" />
            {item.label}
          </p>
        </div>
      ))}
    </div>
  );
}
