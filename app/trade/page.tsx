import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { BaseTokenMarket } from "@/components/market/base-token-market";
import { EVM_CHAINS } from "@/lib/chains";
import { supportedEvmChainsLabel } from "@/lib/market/structure-core";

export const metadata: Metadata = pageMetadata({
  title: "Token market",
  description:
    "Swap tokens across the EVM chains PLUCO supports, and buy or sell Bitcoin, with live routing quotes, official token icons and swaps signed in your wallet.",
  path: "/trade/",
});

export default function TradePage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap flex flex-col items-center py-6 text-center sm:py-10">
          <p className="eyebrow">Multi-chain token market</p>
          <h1 className="mt-2 max-w-[760px] text-balance text-[26px] leading-[1.08] sm:text-[38px]">Trade tokens across chains.</h1>
          <p className="mt-2 hidden max-w-[560px] text-[13px] leading-6 text-mute sm:block">Swap native tokens, stablecoins and major tokens on {supportedEvmChainsLabel(EVM_CHAINS.length)} — same chain or across chains — and buy or sell Bitcoin with the account wallet. Live quotes, exact-amount approvals, and every swap signed in your wallet. PLUCO&apos;s swap fee and LI.FI routing (about 0.25%) are shown in the quote, plus the pool fee, price impact and the pay chain&apos;s gas — check the quote before you sign. NFT collecting and selling settle on Base.</p>
          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[10px] text-mute"><span className="live-indicator h-1.5 w-1.5 rounded-full bg-paper" /> {EVM_CHAINS.length} EVM chains + Bitcoin · NFTs on Base</div>
        </div>
      </section>
      <section className="wrap py-5 sm:py-10">
        <BaseTokenMarket />
      </section>
    </main>
  );
}
