import type { Metadata } from "next";

// Client page, so its title lives here instead of inheriting "Home".
export const metadata: Metadata = {
  title: "Feed",
  description: "The latest active PLUCO listings in the current scan, read live from Base.",
  robots: { index: false, follow: true },
};

export default function AppFeedLayout({ children }: { children: React.ReactNode }) {
  return children;
}
