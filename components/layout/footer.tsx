"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Circuitry } from "@/components/ui/circuitry";
import { SITE_ORIGIN } from "@/lib/seo";

const COLUMNS = [
  {
    heading: "Marketplace",
    links: [
      { label: "Marketplace", href: "/marketplace" },
      { label: "Explore", href: "/explore" },
      { label: "Collections", href: "/collections" },
      { label: "Trade", href: "/trade" },
      { label: "Rankings", href: "/rankings" },
      { label: "Activity", href: "/activity" },
    ],
  },
  {
    heading: "Create",
    links: [
      { label: "Creator Studio", href: "/studio" },
      { label: "Launch", href: "/launch" },
      { label: "Mint", href: "/mint" },
      { label: "Sell", href: "/sell" },
    ],
  },
  {
    heading: "Company",
    links: [
      { label: "About", href: "/about" },
      { label: "Creators", href: "/creators" },
      { label: "Protocol", href: "/protocol" },
      { label: "Brand", href: "/brand" },
    ],
  },
  {
    heading: "Support",
    links: [
      { label: "Docs", href: "/docs" },
      { label: "Verification", href: "/verification" },
      { label: "Contact", href: "/contact" },
      { label: "Legal", href: "/legal" },
      { label: "Community", href: "/community" },
    ],
  },
] as const;

export function Footer() {
  const pathname = usePathname();
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

  return (
    <footer className={"relative mt-auto overflow-hidden border-t border-line" + (path.startsWith("/app") ? " pb-24" : "")}>
      <Circuitry variant="footer" />
      <div className="wrap relative z-10 py-10 text-[11px] text-faint">
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4">
          {COLUMNS.map((column) => (
            <div key={column.heading} className="min-w-0">
              <h2 className="text-[10px] font-semibold uppercase tracking-[.22em] text-faint">
                {column.heading}
              </h2>
              <ul className="mt-1 grid">
                {column.links.map(({ label, href }) => {
                  const active = path === href || path.startsWith(href + "/");
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        aria-current={active ? "page" : undefined}
                        className={
                          "focus-ring flex min-h-11 items-center rounded text-[12.5px] transition hover:text-paper " +
                          (active ? "font-semibold text-paper" : "text-mute")
                        }
                      >
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="mt-6 flex flex-col items-center justify-center gap-1 border-t border-line pt-5 text-center sm:flex-row sm:gap-3">
          <span>© {new Date().getFullYear()} VECTOLITH</span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span>Built for art and the people who collect it.</span>
        </div>
        <p className="mx-auto mt-3 max-w-[560px] text-center text-[11px] leading-5 text-faint">
          Official site: <span className="text-mute">{SITE_ORIGIN.replace("https://", "")}</span> — check the
          address before signing. PLUCO will never ask for your seed phrase or private key;
          any site or message that does is not PLUCO.
        </p>
      </div>
    </footer>
  );
}
