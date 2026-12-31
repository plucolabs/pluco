import { AppBottomNav } from "@/components/layout/app-bottom-nav";

import type { Metadata } from "next";

// Signed-in app surface: not indexable content (also disallowed in
// robots.ts). No canonical here — it would be inherited by every /app/*
// sub-route and point them all at /app/.
export const metadata: Metadata = {
  // Default for /app itself; feed/explore layouts set their own titles so
  // every /app/* route does not read "Home". (Wallet sets its own too.)
  title: { default: "Home", template: "%s | PLUCO" },
  description: "Your PLUCO home: feed, explore and wallet.",
  robots: { index: false, follow: true },
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  // Single top offset: main's global 56px header clearance is raised to
  // 76px here instead of stacking layout pt-6 on top of it.
  return (
    <div className="wrap pb-[calc(7rem+env(safe-area-inset-bottom))] [&>main]:pt-[76px]">
      {children}
      <AppBottomNav />
    </div>
  );
}
