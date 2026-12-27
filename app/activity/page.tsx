import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ActivityView } from "@/components/market/activity-view";

export const metadata: Metadata = pageMetadata({
  title: "Activity",
  description:
    "Onchain listing, price-update, delisting and sale events from the deployed PLUCO marketplace on Base, from the recent activity window (roughly the last 66 minutes).",
  path: "/activity/",
});

export default function ActivityPage() {
  return (
    <main>
      <section className="border-b border-line">
        <div className="wrap py-10 sm:py-12">
          <p className="eyebrow">Activity</p>
          <h1 className="mt-3 text-balance text-[34px] leading-[1.05] sm:text-[42px]">What the market is doing.</h1>
          <p className="mt-3 max-w-[520px] text-[13px] leading-6 text-mute">
            Recent marketplace activity recorded on Base, from the recent activity window (roughly the last 66 minutes).
          </p>
        </div>
      </section>
      <section className="wrap py-8">
        <div className="w-full">
          <ActivityView />
        </div>
      </section>
    </main>
  );
}
