import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./glass.css";
import { Navbar } from "@/components/layout/navbar";
import { SiteFooter } from "@/components/layout/site-footer";
import { WalletProvider } from "@/components/account/wallet-provider";
import { AccountGate } from "@/components/account/account-gate";
import { asset } from "@/lib/asset";
import { OG_IMAGE, SITE_ORIGIN, absoluteUrl, serializeJsonLd } from "@/lib/seo";

const body = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-body",
  weight: "100 900",
});
const heading = localFont({
  src: "../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
  variable: "--font-heading",
  weight: "300 700",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: "PLUCO | Discover, collect and sell digital art",
    template: "%s | PLUCO",
  },
  description:
    "Discover digital art, explore collections, and collect or sell artwork, with a wallet for every EVM chain and Bitcoin.",
  applicationName: "PLUCO",
  keywords: ["NFT marketplace", "digital art", "collectibles", "mint", "PLUCO"],
  authors: [{ name: "Vectolith" }],
  creator: "Vectolith",
  category: "marketplace",
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
  openGraph: {
    type: "website",
    siteName: "PLUCO",
    title: "PLUCO | Discover, collect and sell digital art",
    description:
      "Discover digital art, explore collections, and collect or sell artwork, with a wallet for every EVM chain and Bitcoin.",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "PLUCO | Discover, collect and sell digital art",
    description:
      "Discover digital art, explore collections, and collect or sell artwork, with a wallet for every EVM chain and Bitcoin.",
    images: [OG_IMAGE.url],
  },
      icons: {
        icon: [
          { url: asset("/brand/pluco-badge.png"), type: "image/png" },
          { url: asset("/brand/pluco-tile-dark.png"), type: "image/png", media: "(prefers-color-scheme: dark)" },
          { url: asset("/brand/pluco-tile-light.png"), type: "image/png", media: "(prefers-color-scheme: light)" },
        ],
        apple: [{ url: asset("/brand/pluco-badge.png"), type: "image/png" }],
      },
      manifest: asset("/manifest.webmanifest"),
};

export const viewport: Viewport = {
  // PLUCO is dark-only (black/white); no light theme colour.
  themeColor: "#050505",
  colorScheme: "dark",
  viewportFit: "cover",
};

// Site identity for crawlers on every page (collection/item/trade
// pages add their own entity JSON-LD). Real facts only: the site,
// its operator name as shown in the footer, and the share image.
const SITE_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": absoluteUrl("/#website"),
      url: absoluteUrl("/"),
      name: "PLUCO",
      description:
        "Discover digital art, explore collections, and collect or sell artwork, with a wallet for every EVM chain and Bitcoin.",
      publisher: { "@id": absoluteUrl("/#organization") },
    },
    {
      "@type": "Organization",
      "@id": absoluteUrl("/#organization"),
      name: "PLUCO",
      url: absoluteUrl("/"),
      logo: absoluteUrl("/brand/pluco-badge.png"),
      image: absoluteUrl(OG_IMAGE.url),
    },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable}`}>
      <body className="flex min-h-screen flex-col">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(SITE_JSON_LD) }}
        />
        <a href="#main-content" className="skip-link">Skip to content</a>
        <WalletProvider>
          <AccountGate>
            <Navbar />
            <div id="main-content" tabIndex={-1} className="flex w-full flex-1 flex-col outline-none">{children}</div>
            <SiteFooter />
          </AccountGate>
        </WalletProvider>
      </body>
    </html>
  );
}
