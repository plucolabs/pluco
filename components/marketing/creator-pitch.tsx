import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  CircleHelp,
  CircleUserRound,
  Coins,
  Compass,
  Gem,
  Layers,
  Rocket,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";

const steps = [
  {
    n: "01",
    icon: CircleUserRound,
    title: "Connect your wallet",
    body: "Continue with email, Google or a passkey and a wallet is created for you, synced across devices — or connect the wallet you already use. That one account collects and creates: there is no separate creator signup or approval.",
  },
  {
    n: "02",
    icon: Rocket,
    title: "Launch your collection",
    body: "Name it and choose a supply of up to 200. Launching deploys your own ERC-721 contract and mints nothing — pieces are minted afterwards, as the work is ready. The royalty starts at 7.5% and you can adjust it later in Studio.",
  },
  {
    n: "03",
    icon: Sparkles,
    title: "Mint and list",
    body: "Mint pieces as they are ready and list them on the marketplace at the price you choose.",
  },
  {
    n: "04",
    icon: Coins,
    title: "Get paid on marketplace resales",
    body: "Collectors pay in ETH on Base. On resales through the PLUCO marketplace, your royalty is credited to you out of the sale proceeds — withdraw it from Studio. Other venues may not honour EIP-2981.",
  },
];

const features = [
  {
    icon: Coins,
    title: "Royalties built in",
    body: "Earn an EIP-2981 royalty on resales through the PLUCO marketplace. It starts at 7.5% at launch; adjust it any time in Studio, up to 20%. Other marketplaces may not honour it.",
  },
  {
    icon: Layers,
    title: "Up to 200 pieces",
    body: "Choose your supply at launch, from a single piece up to 200 numbered works, and mint them as the work is ready.",
  },
  {
    icon: BadgeCheck,
    title: "Your contract, your name",
    body: "Each collection is its own onchain contract owned by you. Registration records who registered it; it is not identity verification, so collectors should check the contract address.",
  },
  {
    icon: Gem,
    title: "No listing fees",
    body: "Launching and listing carry no PLUCO fee — just Base network gas, which varies with network conditions. A marketplace fee (read onchain, capped at 5%) applies only when a piece sells.",
  },
  {
    icon: ShieldCheck,
    title: "A wallet for every chain",
    body: "One EVM wallet address works on Base, Ethereum, Arbitrum, Optimism, Polygon, BNB Smart Chain and Avalanche, plus a Bitcoin wallet — created with your account or brought from any wallet app.",
  },
  {
    icon: Layers,
    title: "Bring an existing collection",
    body: "Already deployed an ERC-721 on Base? Register it in Studio — no redeploy, no new contract. Your holders, supply and history stay exactly where they are; PLUCO adds discovery and a marketplace.",
  },
  {
    icon: Wallet,
    title: "A wallet included",
    body: "No extension required. Continue with email, Google or a passkey and your wallet is created automatically — or bring MetaMask, Coinbase Wallet or any wallet app.",
  },
];

const faqs = [
  {
    q: "What does it cost to launch a collection?",
    a: "No PLUCO fee to create or register a collection, and no fee to list a piece — you only pay Base network gas, which varies with network conditions. Two fees apply later: primary mints carry a mint fee to the PLUCO treasury, currently 2.5% by default at launch (you can set it at deploy, capped at 10% in the contract), and when a piece resells on the PLUCO marketplace, the marketplace fee (currently 2.5%, capped at 5% in the contract, read live on the protocol page) is deducted from the sale proceeds.",
  },
  {
    q: "How do royalties work?",
    a: "Every collection carries an EIP-2981 royalty. It starts at 7.5% when you launch, and you can change the rate (up to 20%) and receiver later in Studio. When a piece is resold on the PLUCO marketplace, your royalty is credited to you out of the sale proceeds and you withdraw it from Studio; other marketplaces may not honour EIP-2981 royalties.",
  },
  {
    q: "Do I need a crypto wallet?",
    a: "No. Continuing with email creates a self-custodial wallet for you, synced across devices. You can also connect MetaMask, Coinbase Wallet, Rabby or any wallet app.",
  },
  {
    q: "How many pieces can one collection hold?",
    a: "You choose the supply at launch, from a single piece up to 200. Nothing is minted automatically — you mint pieces whenever the work is ready.",
  },
  {
    q: "Which chain is PLUCO on?",
    a: "The marketplace runs on Base mainnet: gas is paid in ETH, and prices and sales are denominated in ETH. Your wallet is one EVM address that works on Base, Ethereum, Arbitrum, Optimism, Polygon, BNB Smart Chain and Avalanche — plus a Bitcoin wallet.",
  },
  {
    q: "How do collectors pay?",
    a: "With ETH on Base through the marketplace. The buyer pays the listed price; the protocol fee and creator royalty are deducted from the proceeds and credited onchain in the same transaction, for the seller, creator and treasury to withdraw.",
  },
];

export function CreatorSteps({ showMore = true }: { showMore?: boolean }) {
  return (
    <section className="section-pad border-t border-line">
      <div className="wrap">
        <div className="mx-auto max-w-[640px] text-center">
          <p className="eyebrow">For creators</p>
          <h2 className="mt-4 text-balance text-[32px] leading-[1.05] sm:text-[46px]">
            From first upload to first sale in four steps.
          </h2>
          <p className="mt-4 text-[14px] leading-7 text-mute">
            No applications and no invites to register a collection you own. Bring your work and open your collection — registry admin powers and delisting rules are stated plainly in the legal page.
          </p>
        </div>

            <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step, i) => (
                <li
                  key={step.n}
                  className="lift card flex flex-col p-6"
                  style={{ animationDelay: `-${i * 1.6}s` }}
                >
              <span className="flex items-center justify-between">
                <span className="step-num">{step.n}</span>
                <step.icon size={18} aria-hidden="true" className="text-mute" />
              </span>
              <h3 className="mt-4 text-[19px] leading-tight">{step.title}</h3>
              <p className="mt-2.5 text-[13px] leading-6 text-mute">{step.body}</p>
            </li>
          ))}
        </ol>

        {showMore ? (
          <div className="mt-9 flex justify-center">
            <Link href="/creators" className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-paper hover:underline">
              More for creators <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function CreatorFeatures() {
  return (
    <section className="section-pad border-t border-line">
      <div className="wrap">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:items-start">
          <div className="lg:sticky lg:top-24">
            <p className="eyebrow">Why PLUCO</p>
            <h2 className="mt-4 text-balance text-[32px] leading-[1.05] sm:text-[44px]">
              Built for the artist, with the rules in the open.
            </h2>
            <p className="mt-4 max-w-[380px] text-[14px] leading-7 text-mute">
              Everything a creator needs to publish, sell and keep earning on their own terms — with fees, admin powers and delisting rules disclosed, not hidden.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {features.map(({ icon: Icon, title, body }) => (
                  <div key={title} className="lift card p-5">
                    <span className="glass grid h-9 w-9 place-items-center rounded-full text-paper">
                  <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-[16px] leading-tight">{title}</h3>
                <p className="mt-2 text-[13px] leading-6 text-mute">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function CreatorFaq() {
  return (
    <section className="section-pad border-t border-line">
      <div className="wrap">
        <div className="mx-auto max-w-[760px]">
          <div className="text-center">
            <p className="eyebrow">Questions</p>
            <h2 className="mt-4 text-balance text-[32px] leading-[1.05] sm:text-[42px]">
              Good to know before you launch.
            </h2>
          </div>
          <div className="mt-10 grid gap-3">
            {faqs.map((faq) => (
              <details key={faq.q} className="faq-item card px-5 sm:px-6">
                <summary className="flex min-h-11 items-center gap-3 py-3 text-[15px] font-medium text-paper">
                  <CircleHelp size={16} aria-hidden="true" className="shrink-0 text-faint" />
                  {faq.q}
                </summary>
                <p className="max-w-[620px] pb-4 text-[13px] leading-6 text-mute">{faq.a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function CreatorCta() {
  return (
        <section className="relative overflow-hidden border-t border-line">
          <div className="wrap relative z-10 flex flex-col items-center py-16 text-center sm:py-24">
        <p className="eyebrow">Make it yours</p>
        <h2 className="mt-4 max-w-[680px] text-balance text-[34px] leading-[1.04] sm:text-[52px]">
          The next piece someone falls for could be yours.
        </h2>
        <p className="mt-4 max-w-[480px] text-[14px] leading-7 text-mute">
          Create an account, open your collection and put your work in front of collectors on Base.
        </p>
        <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row">
          <Link href="/launch" className="btn btn-light h-12 px-6 text-[14px]">
            Start a collection <Rocket size={16} aria-hidden="true" />
          </Link>
          <Link href="/explore" className="btn-secondary h-12 px-6 text-[14px]">
            <Compass size={16} aria-hidden="true" />
            Explore the market
          </Link>
        </div>
      </div>
    </section>
  );
}
