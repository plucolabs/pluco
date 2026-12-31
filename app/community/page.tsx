import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { PageHero } from "@/components/layout/page-hero";
import { Mail, Users } from "lucide-react";

export const metadata: Metadata = pageMetadata({
  title: "Community",
  description:
    "PLUCO community status: no membership rooms, holder-only sessions or community events are live yet.",
  path: "/community/",
  noindex: true,
});

export default function CommunityPage() {
  return (
    <main>
      <PageHero
        eyebrow="Community"
        title="Community spaces are not live yet."
        body="PLUCO does not currently operate membership rooms, holder-only sessions or community events. We will publish access details when those services are implemented."
      />
      <section className="wrap py-16">
        <div className="max-w-2xl border border-line bg-surface p-8">
          <p className="eyebrow">Current status</p>
          <h2 className="mt-3 flex items-center gap-2 text-2xl font-semibold"><Users size={18} aria-hidden="true" /> No active community spaces</h2>
          <p className="mt-3 text-sm leading-6 text-body">No member counts, gatherings or access promises are displayed until they are backed by live product services.</p>
          <Link href="/contact" className="mt-6 inline-flex min-h-11 items-center gap-2 border border-line px-4 py-3 text-sm hover:border-line-strong"><Mail size={14} aria-hidden="true" /> Contact PLUCO</Link>
        </div>
      </section>
    </main>
  );
}
