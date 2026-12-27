import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// The protocol page is a client component (it loads deployed addresses from
// the shared chain config), so its metadata lives in this layout.
export const metadata: Metadata = pageMetadata({
  title: "How it works",
  description:
    "How PLUCO works on Base: the collection registry, creator collections, non-custodial marketplace settlement, royalties credited to creators, and the deployed contract addresses.",
  path: "/protocol/",
});

export default function ProtocolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
