import { pageMetadata, SITE_ORIGIN } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { WalletHub } from "@/components/account/wallet-hub";

export const metadata = pageMetadata({
  title: "Log in, sign up and wallet",
  description: "Log in or sign up with email, Google or passkey — your wallet is created for you — or connect Coinbase Wallet, MetaMask or WalletConnect.",
  path: "/connect/",
  // Sign-in surface: keep it out of search indexes (and the sitemap).
  noindex: true,
});

export default function ConnectPage() {
  return (
    <main>
      <PageHero
        eyebrow="Wallet access"
        title="Your wallet. Your collection."
        body="Continue with email and a self-custodial wallet is created for you — one EVM wallet that works on every supported chain and one Bitcoin wallet, synced across devices — or connect Coinbase Wallet, MetaMask, or any wallet app."
      />
      <section className="wrap grid gap-12 py-12 lg:grid-cols-[1.15fr_0.85fr]">
        <WalletHub />
        <div>
          <div className="border-t border-line">
            {[
              ["Continue with email, Google or passkey", "Sign-up creates your wallet automatically. The same wallet syncs across your devices, like OpenSea."],
              ["Or connect a wallet app", "Coinbase Wallet and MetaMask connect directly; WalletConnect pairs Bitget, Trust, Rainbow and other wallet apps."],
              ["Import safely", "If you have a recovery phrase or private key, import it inside your wallet app. PLUCO never receives or stores it."],
              ["Fund with ETH, POL, BNB or AVAX", "Send the native token on any supported chain to your one EVM address, or use the Buy feature inside your wallet app."],
              ["Collect on Base", "PLUCO purchases and seller payments settle on Base. Check the network and transaction details in your wallet before approving."],
              ["One account for collecting and creating", "Your wallet is your PLUCO account. The same account collects and creates at will — launch, mint, sell and use Creator Studio with no separate signup, no role and no approval step. Browsing and buying need no sign-in; creating asks for a wallet sign-in."],
              ["Check the domain first", `The official PLUCO site is ${SITE_ORIGIN.replace("https://", "")}. Lookalike domains are a common scam: check the address bar before connecting or signing, and never enter a seed phrase on any website — PLUCO will never ask for one.`],
            ].map(([title, body], index) => (
              <div key={title} className="grid grid-cols-[36px_1fr] gap-4 border-b border-line py-5">
                <span className="num pt-1 text-[11px] tracking-[.16em] text-faint">{String(index + 1).padStart(2, "0")}</span>
                <div>
                  <h3 className="text-[15px]">{title}</h3>
                  <p className="mt-1.5 text-[12px] leading-6 text-mute">{body}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button href="/explore" variant="secondary">Explore NFTs</Button>
            <Button href="/protocol" variant="ghost">How PLUCO works</Button>
          </div>
        </div>
      </section>
    </main>
  );
}
