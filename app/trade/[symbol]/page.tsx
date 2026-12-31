import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TokenDetail } from "@/components/market/token-detail";
import { CURATED_TOKENS, tokenBySlug, tokenPagePath, tokenSlug } from "@/lib/tokens";
import { absoluteUrl, serializeJsonLd } from "@/lib/seo";

export const dynamicParams = false;
export function generateStaticParams() {
  return CURATED_TOKENS.map((token) => ({ symbol: tokenSlug(token) }));
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const { symbol } = await params;
  const token = tokenBySlug(symbol);
  if (!token) return { robots: { index: false, follow: false } };
  const title = `${token.name} (${token.symbol}) price on Base`;
  const description = `Live ${token.symbol} price, chart, liquidity, volume and market cap on Base — and swap ${token.symbol} in your wallet on PLUCO.`;
  const path = tokenPagePath(token);
  const image = absoluteUrl(token.icon);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: "PLUCO",
      title: `${title} | PLUCO`,
      description,
      url: path,
      images: [{ url: image, alt: `${token.name} logo` }],
    },
    twitter: { card: "summary", title: `${title} | PLUCO`, description, images: [image] },
  };
}

export default async function TokenPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const token = tokenBySlug(symbol);
  if (!token) notFound();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: `${token.name} (${token.symbol})`,
    description: `${token.name} (${token.symbol}) on Base mainnet. Live price, chart and swapping on PLUCO.`,
    image: absoluteUrl(token.icon),
    url: absoluteUrl(tokenPagePath(token)),
    brand: { "@type": "Brand", name: token.name },
  };
  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <section className="wrap py-8 sm:py-12">
        <TokenDetail token={token} />
      </section>
    </main>
  );
}
