import type { Metadata } from "next";

// Client page, so its title lives here instead of inheriting "Home".
export const metadata: Metadata = {
  title: "Explore",
  description: "Search artwork and collections listed on PLUCO, read live from Base.",
  robots: { index: false, follow: true },
};

export default function AppExploreLayout({ children }: { children: React.ReactNode }) {
  return children;
}
