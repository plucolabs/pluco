import type { Metadata } from "next";
import { pageMetadata, SITE_ORIGIN } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";

export const metadata: Metadata = pageMetadata({
  title: "Legal, terms and privacy",
  description:
    "PLUCO terms, fees and privacy in plain language: which processors see what, what stays onchain, admin powers, and what PLUCO does not do with your data.",
  path: "/legal/",
});

const EFFECTIVE_DATE = "30 December 2026";

const sections = [
  {
    h: "Software, as is",
    p: "PLUCO is software. The contracts and this interface are provided as is, without warranty. You are responsible for the wallets and transactions you sign. Nothing on PLUCO is financial advice, and artwork and token prices can go to zero. Confirmed blockchain transactions cannot be reversed by PLUCO.",
  },
  {
    h: "Who may use PLUCO",
    p: "You must be at least 18 (or the age of majority where you live), legally able to enter these terms, and not barred from using PLUCO under sanctions or other applicable law. Do not use PLUCO for anything unlawful, to infringe anyone's rights, or to impersonate another artist, collection or person. You are responsible for your own taxes on mints, sales and swaps; PLUCO does not withhold or report taxes for you.",
  },
  {
    h: "Fees: marketplace, mints and swaps",
    p: "The deployed marketplace currently charges 2.5% on secondary sales, read live in the app and capped at 5% in the contract; the marketplace owner can change the rate within that cap, and can also change the treasury address and the registry the marketplace reads. The deployed reference collection currently routes 2.5% of each primary mint to the treasury; newly launched collections set their own mint fee at deployment, capped at 10%. Listing has no protocol fee. Collection royalties are separate and controlled by each collection contract. Base network gas is paid separately. One limitation to know: on the deployed marketplace contract, a collection royalty set sufficiently high can make a sale fail to settle, so check a collection's royalty before listing or buying. Token swaps are routed by LI.FI: PLUCO charges a swap fee of up to 0.5% of the amount sent (the exact rate is shown in the quote before you sign), and LI.FI charges a routing fee of about 0.25% of the swap amount, on top of the liquidity pool's own fee, price impact and the pay chain's own gas (an EVM chain PLUCO supports). The quote shown before you sign is the figure to check; fees are deducted in the route, not added afterwards.",
  },
  {
    h: "No custody",
    p: "PLUCO does not custody your tokens. Marketplace sale proceeds are credited onchain to the seller, royalty receiver and treasury for withdrawal. If you sign in with email, Google or a passkey, your embedded EVM Wallet is provided by Privy: one wallet whose EVM address works on the EVM chains PLUCO supports and that also holds Bitcoin at its Bitcoin address; PLUCO never sees or holds its keys. If you connect Coinbase Wallet, MetaMask or WalletConnect, that wallet stays in your control. The legacy device wallet is encrypted on your own device — PLUCO cannot reset its passphrase or recover it for you, only your seed phrase can.",
  },
  {
    h: "Registry rules and admin powers",
    p: "Registration is open, but it is not gatekeeper-free and it is not identity verification. If a collection contract exposes an owner, only that owner can register it. If a contract has no owner, anyone can register it — so the address shown as having registered a collection is the registrant, not proof that they created the work, and impersonation is possible. Always check the contract address itself. The registry owner can force-delist any collection (forceDelist) and can set a collection active or inactive (setActive); the registering artist can also delist their own collection. The marketplace owner can set the sale fee within the 5% cap, change the treasury, and point the marketplace at a different registry. PLUCO may also hide collections or listings from this interface, remove uploaded artwork or metadata, and suspend accounts that break these terms. Delisting or hiding does not move or seize your tokens, which stay in your wallet or the contracts.",
  },
  {
    h: "Your content and licence",
    p: "Artists keep ownership of their work. By uploading artwork or metadata you grant PLUCO a non-exclusive, royalty-free licence to host, store, reproduce and display it as needed to operate and promote the marketplace, including serving it publicly so wallets and other marketplaces can fetch it. You confirm you have the rights to grant that licence. The registry does not screen or endorse what is listed.",
  },
  {
    h: "Takedowns and reports",
    p: "Copyright, impersonation and safety reports go through the contact page (/contact). For anything private — personal data, identity documents, legal notices — do not post the details in a public GitHub issue: open a minimal issue asking for a private channel, with no personal data in it, and the report will be followed up privately. There is no support email address. PLUCO may delist, hide or remove reported content while a report is reviewed, and may remove it permanently if it breaks these terms or the law.",
  },
  {
    h: "Privacy: sign-in and accounts",
    p: "PLUCO has one kind of account: your wallet. Continue with email, Google or a passkey and Privy creates your embedded EVM Wallet (one EVM address for the EVM chains PLUCO supports, holding Bitcoin too), and processes the email address or Google account identifier you sign in with; or connect Coinbase Wallet, MetaMask or WalletConnect. The same wallet account collects and creates — there is no separate creator account. For artwork and collection-profile uploads, Supabase Auth verifies one free Sign-In with Ethereum signature from your wallet (no password and no email stored by Supabase) and stores the uploads under that wallet's account. PLUCO itself does not receive your Google password, your passkey, or your wallet keys.",
  },
  {
    h: "Privacy: processors that see your activity",
    p: "Using PLUCO sends data to the services that power it. LI.FI receives your wallet address, the chains, tokens and amounts you request quotes for, and executes the routing you sign. DexScreener, CoinGecko and GeckoTerminal receive token/pool addresses (not your identity) to return prices, liquidity and chart candles. Supabase stores your artwork/metadata uploads: uploads go to a public storage bucket under a path containing your wallet account's Supabase user ID, so anyone with the URL can fetch them and the user ID is visible in the path. WalletConnect (relay), Coinbase Wallet and MetaMask process your connection and signing requests under their own privacy policies. Artwork and metadata hosted on IPFS are fetched through public IPFS gateways, and creator-hosted metadata is fetched from whatever host the creator published it on; those hosts see your IP address and the file requested. Reading collections, listings and balances sends your wallet address and the contract addresses being read to the relevant chain's RPC providers (for Base: Base's public RPC, dRPC and PublicNode; for other supported chains, the public RPC endpoints listed in lib/chains.ts), and reading a Bitcoin balance sends your EVM Wallet's Bitcoin address to mempool.space. The site is hosted on Cloudflare Workers, so Cloudflare processes standard request data (such as IP address and user agent) to serve and protect it. PLUCO does not sell your personal data and does not run advertising trackers.",
  },
  {
    h: "Privacy: browser storage and cookies",
    p: "PLUCO keeps data in your browser's localStorage: your last connected wallet choice and sign-in preferences (including Privy intent/opt-out flags), cached catalog and indexed sale history, your watchlist, seen-alert IDs, locally saved offers, custom token addresses, portfolio preferences and balance history, pending mint/registration records, and — for the legacy device wallet — the encrypted wallet itself (pluco.wallet.v1). Warning: clearing site data destroys that legacy wallet on this device; without your seed phrase it cannot be recovered, so back the phrase up before clearing anything. The sign-in and wallet SDKs (Privy, Supabase, WalletConnect, Coinbase, MetaMask) also keep their own session tokens and settings in localStorage, sessionStorage and/or cookies under their own names, so you stay signed in; clearing site data signs you out of those too. PLUCO sets no advertising cookies of its own.",
  },
  {
    h: "Privacy: onchain data is public",
    p: "Anything you do onchain — mints, listings, sales, transfers and the wallet addresses involved — is public on Base forever, visible to anyone through a block explorer, whether or not you use PLUCO. Artwork and metadata uploaded for a mint are stored so wallets and marketplaces can fetch them publicly. Do not put private information in artwork, titles or descriptions.",
  },
  {
    h: "Retention and deletion",
    p: "Account data is kept while your account exists. You can ask for your PLUCO account and your uploaded artwork/metadata to be deleted via the contact route above; deletion removes them from PLUCO's storage, subject to backups expiring in the ordinary course and to records PLUCO must keep by law. Deletion cannot remove onchain data, copies other people or gateways have already fetched, or content other marketplaces have indexed.",
  },
  {
    h: "Official domain and phishing",
    p: `The official PLUCO site is ${SITE_ORIGIN.replace("https://", "")}. Check the address bar before connecting a wallet or signing anything; lookalike domains are a common scam. Nobody from PLUCO will ever ask for your seed phrase or private key, ask you to send funds to "verify" a wallet, or DM you a mint link. If a page asks for your seed phrase, it is not PLUCO — close it.`,
  },
  {
    h: "Changes and governing law",
    p: `These terms are effective ${EFFECTIVE_DATE}. PLUCO may update them; the updated version will be posted here with a new effective date, and material changes will be flagged on the site before they take effect. Continuing to use PLUCO after a change means you accept the updated terms. These terms are governed by the laws of the jurisdiction in which the PLUCO operator is established, without limiting any mandatory consumer rights you have where you live.`,
  },
  {
    h: "Contact",
    p: "Questions, bugs and take-down requests go through the contact page (/contact) and the project repository on GitHub: github.com/plucolabs/pluco. There is no support email address — GitHub issues are the channel that is actually read, and private matters should start with a minimal issue asking for a private channel (see Takedowns above).",
  },
];

export default function LegalPage() {
  return (
    <main>
      <PageHero
        eyebrow="Legal"
        title="The fine print, plainly."
        body={`PLUCO's terms, fee model and privacy practices, in plain language. Effective ${EFFECTIVE_DATE}.`}
      />
      <section className="wrap grid gap-10 py-12 sm:py-16 lg:grid-cols-[0.6fr_1.4fr] lg:gap-16">
        <div>
          <p className="eyebrow">Terms &amp; privacy</p>
          <p className="mt-4 max-w-[260px] text-[13px] leading-6 text-mute">
            {sections.length} points, effective {EFFECTIVE_DATE}. No longer than it needs to be.
          </p>
          <a
            href="https://github.com/plucolabs/pluco"
            target="_blank"
            rel="noreferrer"
            className="focus-ring mt-4 inline-flex min-h-11 items-center break-all text-[13px] text-paper underline decoration-white/30 underline-offset-4 hover:decoration-white/60"
          >
            github.com/plucolabs/pluco
          </a>
        </div>
        <div className="border-t border-line">
          {sections.map((s, i) => (
            <div
              key={s.h}
              className="grid grid-cols-[36px_minmax(0,1fr)] gap-3 border-b border-line py-5 sm:grid-cols-[48px_minmax(0,1fr)] sm:gap-4 sm:py-6"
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
