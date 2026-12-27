import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = pageMetadata({
  title: "Launch a collection",
  description: "Deploy your own ERC-721 collection on Base and register it on PLUCO.",
  path: "/launch/",
  noindex: true,
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
