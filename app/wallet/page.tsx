import { pageMetadata } from "@/lib/seo";
import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletPanel } from "@/components/account/wallet-panel";

import { Wallet } from "lucide-react";

export const metadata = pageMetadata({
  title: "Legacy device wallet",
  description: "Recover or withdraw from a legacy PLUCO device wallet.",
  path: "/wallet/",
  noindex: true,
});

export default function WalletPage() {
  return (
    <main className="wrap py-16">
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Wallet</p>
      <h1 className="mt-4 flex items-center gap-3 text-3xl font-semibold sm:text-4xl"><Wallet size={24} aria-hidden="true" /> Legacy device wallet</h1>
      <p className="mt-3 max-w-[520px] text-sm leading-6 text-body">
        New wallets are created for you when you continue with email from the Connect button, and they sync
        across devices. This page is only for recovering a legacy device wallet — no PLUCO account needed:
        unlock it with its passphrase to check its balance, export its seed phrase, or withdraw its ETH,
        tokens and NFTs. It is not a marketplace signer, so it cannot mint or buy.
      </p>
      <div className="mt-8 grid max-w-[620px] gap-8">
        <WalletPanel />
        <EmbeddedWalletSetup />
      </div>
    </main>
  );
}
