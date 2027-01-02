import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Reveal } from "@/components/ui/reveal";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = pageMetadata({
  title: "About",
  description:
    "PLUCO is an open marketplace for digital art: deployed registry and marketplace contracts on Base, explicit ownership, and fees stated before you sign.",
  path: "/about/",
});

const principles = [
  {
    t: "Open by default",
    d: "Anyone can browse without an account, and there is no application or allowlist to register a collection you own. Your wallet is your PLUCO account: the same account collects and creates at will, and launching, minting, selling and Creator Studio need only that signed-in wallet. Registration is open, but it is not identity verification: the registry owner can force-delist, and a collection with no contract owner can be registered by anyone, so check contract addresses.",
  },
  {
    t: "Ownership is explicit",
    d: "Sellers keep the token until it sells. Royalties read from EIP-2981. Every fee is stated before you sign, not discovered afterwards.",
  },
  {
    t: "Built to be read",
    d: "The contracts are small, documented and verifiable on Basescan. If you cannot inspect it, you should not trust it.",
  },
];

const facts = [
  ["Chain", "Base mainnet"],
  ["Settlement", "Native ETH"],
  ["Contracts", "Deployed on Base mainnet"],
  ["Marketplace fee", "Applies on sales; exact rate in sale details and Terms"],
];

export default function AboutPage() {
  return (
    <main>
      <PageHero
        eyebrow="About"
        title="An open market for art."
        body="PLUCO is an open marketplace for digital art, bringing artwork, collections and onchain ownership together. The marketplace contracts are on Base mainnet; your wallet works across EVM chains and Bitcoin."
      />

      <section className="wrap py-16">
        <div className="grid gap-px border-y border-line bg-paper/[.06] md:grid-cols-3">
          {principles.map((p, i) => (
            <div key={p.t} className="bg-ink p-8">
              <span className="num text-[11px] tracking-[.18em] text-faint">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h2 className="mt-6 text-[17px]">{p.t}</h2>
              <p className="mt-2 text-[13px] leading-6 text-mute">{p.d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="wrap grid gap-14 py-20 lg:grid-cols-[1fr_.9fr]">
          <Reveal>
            <p className="eyebrow">Status</p>
            <h2 className="mt-4 max-w-[440px] text-[24px] leading-[1.12] sm:text-[30px]">
              Contracts deployed on Base.
            </h2>
            <p className="mt-5 max-w-[420px] text-[13px] leading-6 text-mute">
              The registry, marketplace and reference collection are deployed on Base mainnet.
              Their addresses are listed on the protocol page so anyone can verify them on
              Basescan.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href="/protocol">Read the protocol</Button>
              <Button href="/mint" variant="secondary">
                Reference collection
              </Button>
            </div>
          </Reveal>
          <Reveal>
            <dl className="border-t border-line">
              {facts.map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-baseline justify-between gap-6 border-b border-line py-5"
                >
                  <dt className="text-[13px] text-mute">{k}</dt>
                  <dd className="num text-right text-[13px] text-paper">{v}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>
      </section>
    </main>
  );
}
