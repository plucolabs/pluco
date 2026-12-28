import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { ArrowRight, Compass, Import } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import {
  CreatorCta,
  CreatorFaq,
  CreatorFeatures,
  CreatorSteps,
} from "@/components/marketing/creator-pitch";
import { EarningsCalculator } from "@/components/marketing/earnings-calculator";

export const metadata: Metadata = pageMetadata({
  title: "Creators",
  description:
    "Launch a collection on PLUCO with a supply of up to 100,000 pieces on Base and earn royalties on resales through the PLUCO marketplace.",
  path: "/creators/",
});

export default function CreatorsPage() {
  return (
    <main>
      <PageHero
        eyebrow="Creators"
        title="A place for work worth discovering."
        body="Launch your own collection on Base with a supply of up to 100,000 pieces and earn a royalty on resales through the PLUCO marketplace (other venues may not honour EIP-2981). No applications, no invites — bring the work and open the door."
      />
      <section className="border-b border-line">
        <div className="wrap flex flex-wrap items-center justify-center gap-3 py-6">
          <Link href="/launch" className="btn btn-light h-11 px-5 text-[13px]">
            Start a collection <ArrowRight size={14} />
          </Link>
          <Link href="/studio#import" className="btn-secondary h-11 px-5 text-[13px]">
            <Import size={14} aria-hidden="true" /> Bring an existing collection
          </Link>
          <Link href="/explore" className="btn-secondary h-11 px-5 text-[13px]">
            <Compass size={14} aria-hidden="true" /> See what collectors are buying
          </Link>
        </div>
      </section>
      <CreatorSteps showMore={false} />
      <CreatorFeatures />
      <EarningsCalculator />
      <CreatorFaq />
      <CreatorCta />
    </main>
  );
}
