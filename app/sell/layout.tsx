import type { Metadata } from "next";

// Transactional surface: real title/description for people and shares, but
// kept out of search indexes (also disallowed in robots.ts).
export const metadata: Metadata = {
  title: "Sell artwork",
  description: "List artwork you own for sale on the PLUCO marketplace on Base.",
  alternates: { canonical: "/sell/" },
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
