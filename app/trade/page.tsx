import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { BaseTokenMarket } from "@/components/market/base-token-market";

export const metadata: Metadata = pageMetadata({
  title: "Token market",
  description:
    "Trade native ETH, wrapped and staked ETH, stablecoins and major Base tokens on PLUCO with live routing quotes, official token icons and swaps signed in your wallet.",
  path: "/trade/",
});

export default function TradePage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap flex flex-col items-center py-14 text-center sm:py-16">
          <p className="eyebrow">Base token market</p>
          <h1 className="mt-4 max-w-[760px] text-balance text-[38px] leading-[1.04] sm:text-[54px]">Trade Base tokens.</h1>
          <p className="mt-4 max-w-[560px] text-[13px] leading-7 text-mute">Swap native ETH, wrapped and staked ETH, stablecoins and major Base tokens. Live quotes, exact-amount approvals, and every swap signed in your wallet. PLUCO adds 0% swap fee; LI.FI routing charges about 0.25%, plus the pool fee, price impact and Base gas — check the quote before you sign.</p>
          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[10px] text-mute"><span className="live-indicator h-1.5 w-1.5 rounded-full bg-paper" /> Base mainnet · Chain 8453</div>
        </div>
      </section>
      <section className="wrap py-10 sm:py-14">
        <BaseTokenMarket />
      </section>
    </main>
  );
}
