import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// The portfolio/wallet surface is account-gated and personal: give it its
// own title (not the homepage's) and keep it out of search indexes.
export const metadata: Metadata = pageMetadata({
  title: "Wallet and portfolio",
  description: "Your PLUCO wallet, balances and portfolio across EVM chains and Bitcoin.",
  path: "/app/wallet/",
  noindex: true,
});

export default function WalletLayout({ children }: { children: ReactNode }) {
  return children;
}
