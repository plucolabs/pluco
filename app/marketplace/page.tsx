import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { LiveListings } from "@/components/marketing/live-listings";

export const metadata: Metadata = pageMetadata({
  title: "Marketplace",
  description:
    "Artwork listed on the PLUCO marketplace on Base — up to the newest 100 active listings scanned per marketplace, settling onchain in ETH.",
  path: "/marketplace/",
});

export default function MarketplacePage() {
  return (
    <main>
      <PageHero
        eyebrow="Marketplace"
        title="One market for art on Base."
        body="Listings settle onchain through the PLUCO marketplace on Base, drawn from up to the newest 100 active listings scanned per marketplace (more may exist beyond the scan). The seller keeps the token until it sells. Creator royalties are honoured on PLUCO marketplace resales; other venues may not honour EIP-2981. The marketplace fee is currently 2.5%, capped at 5% in the contract, and read live in the app."
      />
      <section className="wrap py-16">
        <LiveListings max={100} />
        <div className="mt-10 flex flex-wrap gap-3">
          <Button href="/mint">Mint a piece</Button>
          <Button href="/protocol" variant="secondary">How it works</Button>
        </div>
        <p className="mt-8 text-[13px] leading-6 text-mute">
          Looking at Base tokens instead? The{" "}
          <Link href="/trade/" className="text-paper underline underline-offset-4">
            token market
          </Link>{" "}
          lets you swap native ETH, stablecoins and major Base tokens with live quotes.
        </p>
      </section>
    </main>
  );
}
