import type { Metadata } from "next";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = {
  title: "Mint artwork",
  description: "Mint a new piece into your collection on Base with PLUCO.",
  alternates: { canonical: "/mint/" },
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
