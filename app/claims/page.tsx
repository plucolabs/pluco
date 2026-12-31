import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { CreatorClaimForm } from "@/components/creator/creator-claim-form";
import { CreatorClaimHistory } from "@/components/creator/creator-claim-history";

export const metadata: Metadata = pageMetadata({
  title: "Creator claims",
  description: "Creator claims are not available yet on PLUCO: the attestation contract is not deployed and the claim form stays disabled.",
  path: "/claims/",
  noindex: true,
});

export default function CreatorClaimsPage() {
  return (
    <main>
      <PageHero
        eyebrow="Attribution"
        title="Creator claims, with clear evidence boundaries."
        body="The creator-attestation contract is a V2 proposal and is not deployed. The claim form below stays disabled and clearly marked not available until a reviewed contract address is configured; configuration is checked before any evidence document is fetched. A wallet signature records authorization, not legal identity or authorship."
      />
      <section className="wrap py-14">
        <CreatorClaimForm />
        <CreatorClaimHistory />
        <div className="mt-8 grid gap-6 border-t border-line pt-8 md:grid-cols-2">
          <div>
            <h2 className="text-lg font-semibold">What this records</h2>
            <p className="mt-2 text-sm leading-6 text-body">The collection address, claim scope, signing wallet, statement digest, optional artwork digest and evidence-document URI, nonce and expiry are bound to an EIP-712 authorization and submitted to the configured attestation contract.</p>
          </div>
          <div>
            <h2 className="text-lg font-semibold">What this does not establish</h2>
            <p className="mt-2 text-sm leading-6 text-body">It does not verify a person&apos;s civil identity, copyright ownership, originality or truthfulness. PLUCO does not currently offer independent creator review. Competing claims must be considered separately.</p>
          </div>
        </div>
      </section>
    </main>
  );
}
