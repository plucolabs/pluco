import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Reveal } from "@/components/ui/reveal";
import { Download } from "lucide-react";
import { Circuitry } from "@/components/ui/circuitry";
import { asset } from "@/lib/asset";

export const metadata: Metadata = pageMetadata({
  title: "Brand",
  description:
    "The PLUCO identity: wordmark, alien glyph circuitry, black-and-white palette and type system, with downloadable assets.",
  path: "/brand/",
});

// The actual design tokens from app/globals.css — keep these in step.
const swatches = [
  { name: "Ink", value: "#050505" },
  { name: "Surface", value: "#0B0B0C" },
  { name: "Surface 2", value: "#141416" },
  { name: "Paper", value: "#F5F5F3" },
  { name: "Body", value: "#D0D0CE" },
  { name: "Mute", value: "#B8B8B5" },
  { name: "Faint", value: "#8F8F8D" },
];

export default function BrandPage() {
  return (
    <main>
      <PageHero
        eyebrow="Brand"
        title="Identity, restrained."
        body="The PLUCO wordmark, alien glyph circuitry, palette and type system — black and white, dark by design. The one exception is semantic status colour (success, warning and danger in market and wallet states), kept only where colour itself carries the meaning."
      />
      <section className="px-5 sm:px-6 pb-24">
        <div className="mx-auto grid max-w-7xl gap-5 lg:grid-cols-[1.2fr_.8fr]">
          <Reveal>
            <div className="relative grid place-items-center overflow-hidden rounded-none border border-line bg-ink p-10">
              <Circuitry variant="hero" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={asset("/brand/pluco-wordmark-white.png")} alt="PLUCO wordmark" className="relative z-10 w-full max-w-xl" width={400} height={200} />
            </div>
          </Reveal>
          <Reveal>
            <div className="grid h-full grid-cols-2 gap-3">
              {swatches.map((s) => (
                <div key={s.name} className="rounded-none border border-line p-5">
                  <div className="h-14 w-full rounded-lg" style={{ background: s.value }} />
                  <p className="mt-4 text-sm font-semibold">{s.name}</p>
                  <p className="mt-1 text-xs uppercase tracking-[.15em] text-faint">{s.value}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>
      <section className="px-5 sm:px-6 pb-24">
        <div className="mx-auto grid max-w-7xl gap-5 md:grid-cols-2">
          <div className="rounded-none border border-line bg-[#111] p-8">
            <p className="text-xs uppercase tracking-[.2em] text-paper">Typography</p>
            <p className="mt-8 text-5xl font-semibold">Space Grotesk</p>
            <p className="mt-2 text-sm text-body">Headings, tight tracking (-0.035em).</p>
            <p className="mt-10 text-3xl">Inter</p>
            <p className="mt-2 text-sm text-body">Body, interface and UI labels.</p>
          </div>
          <div className="rounded-none border border-line bg-[#111] p-8">
            <p className="text-xs uppercase tracking-[.2em] text-paper">Asset</p>
            <p className="mt-8 text-xl font-semibold">Official wordmark</p>
            <p className="mt-3 text-sm leading-6 text-body">
              White on transparent for dark surfaces, black on transparent for light ones — download the PNG below. The alien glyph circuitry identity layer runs behind it: straight traces, spread with blended opacity, black and white. Semantic status colours are the sole exception, used only for success, warning and danger states.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={asset("/brand/pluco-wordmark-white.png")} download className="focus-ring inline-flex min-h-11 items-center rounded-full border border-paper/20 bg-paper/[.06] px-6 py-3 text-sm font-semibold hover:border-paper/40">
                <span className="inline-flex items-center gap-2"><Download size={14} aria-hidden="true" /> White PNG</span>
              </a>
              <a href={asset("/brand/pluco-wordmark-black.png")} download className="focus-ring inline-flex min-h-11 items-center rounded-full border border-paper/20 bg-paper/[.06] px-6 py-3 text-sm font-semibold hover:border-paper/40">
                <span className="inline-flex items-center gap-2"><Download size={14} aria-hidden="true" /> Black PNG</span>
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
