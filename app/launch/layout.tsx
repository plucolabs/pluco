import type { Metadata } from "next";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = {
  title: "Launch a collection",
  description: "Deploy your own ERC-721 collection on Base and register it on PLUCO.",
  alternates: { canonical: "/launch/" },
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
