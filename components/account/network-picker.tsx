"use client";

/**
 * Network picker with each network's official logo. Callers pass
 * ONLY the networks where the selected token is available.
 */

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
  return (
    <fieldset className="grid gap-1.5">
      <legend className="text-[11px] text-mute">{label}</legend>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {networks.map((network) => {
          const selected = network.chainId === value;
          return (
            <button
              key={network.chainId}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onChange(network.chainId)}
              className={
                "focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-[12px] transition disabled:opacity-50 " +
                (selected
                  ? "border-paper bg-paper font-semibold text-ink"
                  : "border-line bg-ink text-body hover:border-line-strong hover:text-paper")
              }
            >
              <ChainIcon chain={network.chainKey} size={18} />
              {network.name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
