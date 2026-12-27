import type { Metadata } from "next";
import { PageHero } from "@/components/layout/page-hero";

export const metadata: Metadata = {
  title: "Legal, terms and privacy",
  description:
    "PLUCO terms, fees and privacy in plain language: what data sign-in providers process, what stays onchain, and what PLUCO does not do with your data.",
  alternates: { canonical: "/legal/" },
  openGraph: {
    title: "Legal, terms and privacy | PLUCO",
    description:
      "PLUCO terms, fees and privacy in plain language: sign-in data, onchain data, and fees on Base.",
    url: "/legal/",
  },
};

const sections = [
  {
    h: "Software, as is",
    p: "PLUCO is software. The contracts and this interface are provided as is, without warranty. You are responsible for the wallets and transactions you sign. Nothing on PLUCO is financial advice, and artwork and token prices can go to zero.",
  },
  {
    h: "Fees",
    p: "The deployed marketplace currently charges 2.5% on secondary sales, with a 5% contract cap. The deployed reference collection currently routes 2.5% of each primary mint to the treasury; newly launched collections set their own mint fee at deployment, capped at 10%. Listing has no protocol fee. Collection royalties are separate and controlled by each collection contract. Rates can change within the applicable contract limits. Base network gas is paid separately. One limitation to know: on the deployed marketplace contract, a collection royalty set sufficiently high can make a sale fail to settle, so check a collection's royalty before listing or buying.",
  },
  {
    h: "No custody",
    p: "PLUCO does not custody your tokens. Marketplace sale proceeds are credited onchain to the seller, royalty receiver and treasury for withdrawal. If you sign in with email, Google or a passkey, your embedded wallet is provided by Privy; PLUCO never sees or holds its keys. If you connect Coinbase Wallet, MetaMask or WalletConnect, that wallet stays in your control. The legacy device wallet is encrypted on your own device — PLUCO cannot reset its passphrase or recover it for you, only your seed phrase can.",
  },
  {
    h: "Content",
    p: "Artists are responsible for the work they register and for the rights to it. The registry is permissionless; it does not screen or endorse what is listed. Do not upload work you do not have the rights to, and do not use PLUCO for anything unlawful.",
  },
  {
    h: "Privacy: sign-in",
    p: "How you sign in decides who processes your account data. Email, Google and passkey sign-in run through Privy, which creates your embedded wallet and processes the email address or Google account identifier you sign in with. PLUCO email/password accounts run through Supabase Auth, which stores your email address and a hashed password. PLUCO itself does not receive your Google password, your passkey, or your wallet keys.",
  },
  {
    h: "Privacy: hosting, chain reads and your browser",
    p: "The site is hosted on Cloudflare Workers, so Cloudflare processes standard request data (such as IP address and user agent) to serve and protect it. Reading collections, listings and balances sends your wallet address and the contract addresses being read to public Base RPC providers. Market data comes from public price APIs. PLUCO keeps a cache in your browser's localStorage — things like your last connected wallet choice and cached market data — which stays on your device and which you can clear in your browser at any time. PLUCO does not sell your personal data and does not run advertising trackers.",
  },
  {
    h: "Privacy: onchain data is public",
    p: "Anything you do onchain — mints, listings, sales, transfers and the wallet addresses involved — is public on Base forever, visible to anyone through a block explorer, whether or not you use PLUCO. Artwork and metadata uploaded for a mint are stored so wallets and marketplaces can fetch them publicly. Do not put private information in artwork, titles or descriptions.",
  },
  {
    h: "Contact",
    p: "Questions, bugs and take-down requests go through the project repository on GitHub: github.com/vectolith/pluco. There is no support email address — GitHub issues are the channel that is actually read.",
  },
];

export default function LegalPage() {
  return (
    <main>
      <PageHero
        eyebrow="Legal"
        title="The fine print, plainly."
        body="PLUCO's terms, fee model and privacy practices, in plain language."
      />
      <section className="wrap grid gap-16 py-16 lg:grid-cols-[0.6fr_1.4fr]">
        <div>
          <p className="eyebrow">Terms &amp; privacy</p>
          <p className="mt-4 max-w-[260px] text-[13px] leading-6 text-mute">
            {sections.length} points. No longer than it needs to be.
          </p>
          <a
            href="https://github.com/vectolith/pluco"
            target="_blank"
            rel="noreferrer"
            className="focus-ring mt-6 inline-block text-[13px] text-paper underline decoration-white/30 underline-offset-4 hover:decoration-white/60"
          >
            github.com/vectolith/pluco
          </a>
        </div>
        <div className="border-t border-line">
          {sections.map((s, i) => (
            <div
              key={s.h}
              className="grid grid-cols-[48px_1fr] gap-4 border-b border-line py-6"
            >
              <span className="num text-[11px] tracking-[.18em] text-faint">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div>
                <h2 className="text-[16px]">{s.h}</h2>
                <p className="mt-1.5 max-w-[560px] text-[13px] leading-6 text-mute">{s.p}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
