import { AppBottomNav } from "@/components/layout/app-bottom-nav";

import type { Metadata } from "next";

// Signed-in app surface: not indexable content (also disallowed in
// robots.ts). No canonical here — it would be inherited by every /app/*
// sub-route and point them all at /app/.
export const metadata: Metadata = {
  // Default for /app itself; feed/explore layouts set their own titles so
  // every /app/* route does not read "Home". (Wallet sets its own too.)
  title: { default: "Home", template: "%s | PLUCO" },
  description: "Your PLUCO home: feed, explore and wallet on Base.",
  robots: { index: false, follow: true },
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="wrap pb-28 pt-10">
      {children}
      <AppBottomNav />
    </div>
  );
}
