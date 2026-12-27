import type { Metadata } from "next";
import { Marquee } from "@/components/marketing/marquee";
import {
  CreatorCta,
  CreatorFaq,
  CreatorFeatures,
  CreatorSteps,
} from "@/components/marketing/creator-pitch";
import { ProtocolStats } from "@/components/marketing/protocol-stats";
import { HomeShowcase } from "@/components/marketing/home-showcase";
import {
  CategoryStrip,
  FeaturedHero,
  NotableCollections,
  TrendingTable,
} from "@/components/marketing/market-home";

export const metadata: Metadata = {
  title: "PLUCO | Discover, collect and sell art on Base",
  description:
    "PLUCO is the marketplace where independent creators launch a collection, mint up to 200 pieces and earn royalties on every resale — onchain, on Base.",
  alternates: { canonical: "/" },
};

const marqueeItems = [
  "Launch a collection",
  "Mint up to 200 pieces",
  "Royalties on every resale",
  "Built on Base mainnet",
  "No listing fees",
  "A wallet included",
  "Your contract, your name",
];

export default function HomePage() {
  return (
    <main>
      <FeaturedHero />
      <TrendingTable />
      <CategoryStrip />
      <NotableCollections />
      <HomeShowcase
        eyebrow="Fresh on the market"
        title="Art you can collect right now."
        body="Pieces currently listed on PLUCO, read live from Base."
      />
      <Marquee items={marqueeItems} />

      <section className="border-b border-line">
        <div className="wrap py-12 sm:py-16">
          <div className="mx-auto max-w-[640px] text-center">
            <p className="eyebrow">Onchain, right now</p>
            <h2 className="mt-3 text-balance text-[26px] leading-[1.08] sm:text-[34px]">
              A live market, not a waitlist.
            </h2>
          </div>
          <div className="mt-8">
            <ProtocolStats />
          </div>
        </div>
      </section>

      <CreatorSteps />
      <CreatorFeatures />
      <CreatorFaq />
      <CreatorCta />
    </main>
  );
}
