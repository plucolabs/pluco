import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = pageMetadata({
  title: "Sell artwork",
  description: "List artwork you own for sale on the PLUCO marketplace on Base.",
  path: "/sell/",
  noindex: true,
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
