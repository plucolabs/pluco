import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = pageMetadata({
  title: "Mint artwork",
  description: "Mint a new piece into your collection on Base with PLUCO.",
  path: "/mint/",
  noindex: true,
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
