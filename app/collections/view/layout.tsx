import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// Legacy query-style route (client page, so metadata lives in this layout):
// own title, kept out of search indexes — the canonical collection route is
// /collections/<address>/ (also disallowed in robots.ts).
export const metadata: Metadata = pageMetadata({
  title: "Collection",
  description: "Artwork collection on Base, minted and traded on PLUCO.",
  path: "/collections/view/",
  noindex: true,
});

export default function CollectionViewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
