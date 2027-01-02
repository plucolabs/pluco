"use client";

/**
 * Network selector as ONE chip (selected network, official logo).
 * Other networks stay hidden until the chip is tapped — never all
 * networks visible at once. Callers pass ONLY networks where the
 * selected token is available.
 */

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { ChainIcon } from "@/components/ui/chain-icon";
import type { NetworkOption } from "@/lib/wallet/network-picker";

export function NetworkPicker({
  label,
  networks,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  networks: NetworkOption[];
  value: number;
  onChange: (chainId: number) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = networks.find((n) => n.chainId === value) ?? networks[0];
  if (!selected) return null;
  return (
    <div className="relative grid gap-1.5">
      <span className="text-[11px] text-mute">{label}</span>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label + ": " + selected.name}
        onClick={() => setOpen((v) => !v)}
        className="focus-ring inline-flex min-h-11 w-fit items-center gap-2 rounded-full border border-paper bg-paper px-3.5 text-[12px] font-semibold text-ink transition disabled:opacity-50"
      >
        <ChainIcon chain={selected.chainKey} size={18} />
        {selected.name}
        <ChevronDown size={14} aria-hidden="true" className={open ? "rotate-180 transition" : "transition"} />
      </button>
      {open ? (
        <div role="listbox" aria-label={label} className="absolute left-0 top-full z-30 mt-1 grid max-h-64 w-56 overflow-y-auto rounded-2xl border border-line bg-ink p-1.5 shadow-xl">
          {networks.map((network) => {
            const isSelected = network.chainId === value;
            return (
              <button
                key={network.chainId}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={disabled}
                onClick={() => { onChange(network.chainId); setOpen(false); }}
                className="focus-ring flex min-h-11 items-center gap-2 rounded-xl px-3 text-left text-[12.5px] text-body transition hover:bg-paper/[.06] hover:text-paper disabled:opacity-50"
              >
                <ChainIcon chain={network.chainKey} size={18} />
                <span className="flex-1">{network.name}</span>
                {isSelected ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
