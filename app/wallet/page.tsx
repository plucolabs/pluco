import { EmbeddedWalletSetup } from "@/components/account/embedded-wallet-setup";
import { WalletPanel } from "@/components/account/wallet-panel";

import { Wallet } from "lucide-react";

export const metadata = { title: "Wallet" };

export default function WalletPage() {
  return (
    <main className="wrap py-16">
      <p className="text-[11px] uppercase tracking-[.28em] text-faint">Wallet</p>
      <h1 className="mt-4 flex items-center gap-3 text-3xl font-semibold sm:text-4xl"><Wallet size={28} aria-hidden="true" /> Your PLUCO wallet</h1>
      <p className="mt-3 max-w-[520px] text-sm leading-6 text-body">
        Create a wallet here, or restore one from its seed phrase. You can also connect any wallet you already use
        from the Connect button.
      </p>
      <div className="mt-8 grid max-w-[620px] gap-8">
        <WalletPanel />
        <EmbeddedWalletSetup />
      </div>
    </main>
  );
}
