"use client";

import { useEffect, useState } from "react";
import { Layers, ListChecks, Percent } from "lucide-react";
import { useCatalog } from "@/lib/market/use-catalog";

/**
 * Protocol counts from the same shared catalog read as every other live
 * section — no separate RPC calls, and no env-address dependency (the old
 * standalone eth_calls read empty NEXT_PUBLIC_* addresses and showed —).
 */
export function ProtocolStats() {
  const { catalog, loading } = useCatalog();
  // Marketplace fee read from the contract (feeBps); null until read or on
  // error, rendered as a dash — never a hardcoded stand-in. `feeSettled`
  // separates "still reading" from "read failed", so the server-rendered
  // text does not claim a failure before the read has answered.
  const [feePercent, setFeePercent] = useState<number | null>(null);
  const [feeSettled, setFeeSettled] = useState(false);
  useEffect(() => {
    let live = true;
    void import("@/lib/onchain").then(({ readMarketFee }) => readMarketFee())
      .then((fee) => { if (live) { setFeePercent(fee); setFeeSettled(true); } })
      .catch(() => { if (live) { setFeePercent(null); setFeeSettled(true); } });
    return () => { live = false; };
  }, []);
  // Per-stat unknown: a failed registry read blanks only the collections
  // count, a failed listings read only the listings count — never both,
  // and never a zero presented as fact. (Cached catalogs from before the
  // per-source fields existed fall back to the combined error.)
  const registryUnknown = !catalog || (catalog.registryError ?? catalog.error) !== null;
  const listingsUnknown = !catalog || (catalog.listingsError ?? catalog.error) !== null;
  const collections = registryUnknown ? null : catalog.registeredCollections;
  const listings = listingsUnknown ? null : catalog.listingsCreated;
  const note = (unknown: boolean) => (unknown ? (loading && !catalog ? "reading…" : "unknown — could not read") : null);

  const value = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"));

  const items = [
    { value: value(collections), label: "Collections registered", icon: Layers, note: note(registryUnknown) },
    { value: value(listings), label: "Listings created", icon: ListChecks, note: note(listingsUnknown) },
    {
      value: feePercent === null ? "—" : (Number.isInteger(feePercent) ? feePercent.toFixed(0) : feePercent.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")) + "%",
      label: "Marketplace fee on a sale, read onchain (contract cap 5%)",
      icon: Percent,
      note: feePercent === null ? (feeSettled ? "unknown — could not read" : "reading…") : null,
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="lift card px-6 py-6 text-left sm:text-center">
          <p className="num text-[30px] font-semibold leading-none tracking-[-0.04em] sm:text-[35px]">
            {item.value}
          </p>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] uppercase leading-5 tracking-[.18em] text-mute sm:justify-center">
            <item.icon size={14} aria-hidden="true" className="shrink-0" />
            {item.label}
          </p>
          {item.note ? <p className="mt-1 text-[11px] text-faint">{item.note}</p> : null}
        </div>
      ))}
    </div>
  );
}
