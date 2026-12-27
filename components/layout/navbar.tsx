"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BookOpen,
  Brush,
  CircleUser,
  Compass,
  Gift,
  Info,
  LayoutGrid,
  Menu,
  Palette,
  Plus,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  Star,
  Trophy,
  Wallet,
  X,
} from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { WalletButton } from "../account/wallet-button";
import { WalletAvatar } from "../account/wallet-avatar";
import { loadWallet } from "@/lib/wallet/embedded-wallet";
import { useWallet } from "../account/wallet-provider";

const primary = [
  { label: "Explore", href: "/explore", icon: Compass },
  { label: "Collections", href: "/collections", icon: LayoutGrid },
  { label: "Rankings", href: "/rankings", icon: Trophy },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Create", href: "/studio", icon: Plus },
] as const;

const siteLinks = [
  { label: "For creators", href: "/creators", icon: Palette },
  { label: "About", href: "/about", icon: Info },
  { label: "Protocol", href: "/protocol", icon: ScrollText },
  { label: "Docs", href: "/docs", icon: BookOpen },
] as const;

const accountLinks = [
  { label: "Profile", href: "/profile/view", icon: CircleUser },
  { label: "Creator Studio", href: "/studio", icon: Brush },
  { label: "Wallets", href: "/app/wallet", icon: Wallet },
  { label: "Explore", href: "/explore", icon: Star },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Community", href: "/community", icon: Gift },
  { label: "Account", href: "/connect", icon: Settings },
];

export function Navbar() {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [embedded, setEmbedded] = useState<string | null>(null);
  const { account } = useWallet();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const read = () => setEmbedded(loadWallet()?.address ?? null);
    read();
    window.addEventListener("storage", read);
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener("focus", read);
    };
  }, [open]);

  const address = account ?? embedded;

  function search(event: React.FormEvent) {
    event.preventDefault();
    const value = query.trim();
    setOpen(false);
    router.push(value ? "/explore/?q=" + encodeURIComponent(value) : "/explore/");
  }

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

      useEffect(() => {
        if (!menuOpen) return;
        function onKeyDown(event: KeyboardEvent) {
          if (event.key === "Escape") setMenuOpen(false);
        }
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
      }, [menuOpen]);

      return (
        <>
          <header className="fixed inset-x-0 top-0 z-50 border-b border-line bg-ink/95 backdrop-blur-xl">
        <div className="wrap relative flex h-[64px] items-center gap-3 sm:gap-5">
          <div className="flex min-w-0 items-center">
            <Logo small />
          </div>

          <form onSubmit={search} className="relative hidden min-w-0 flex-1 md:block" role="search">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
            <input
              data-bare
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search collections, items and creators"
              aria-label="Search collections, items and creators"
              className="h-11 w-full rounded-xl border border-line bg-surface pl-11 pr-11 text-[13.5px] text-paper outline-none transition placeholder:text-faint hover:border-line-strong focus:border-line-strong"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="focus-ring absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-faint transition hover:text-paper"
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : null}
          </form>

          <nav className="hidden shrink-0 items-center gap-0.5 lg:flex" aria-label="Primary">
            {primary.map(({ label, href, icon: Icon }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[13.5px] font-semibold transition hover:bg-paper/[.06] hover:text-paper ${active ? "text-paper" : "text-body"}`}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
                <button
                  type="button"
                  aria-label={menuOpen ? "Close menu" : "Open menu"}
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((value) => !value)}
                  className="glass focus-ring inline-flex h-9 w-9 items-center justify-center rounded-full text-paper lg:hidden"
                >
                  {menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
                </button>
                <Link
                  href="/app"
                  className="glass focus-ring hidden h-9 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-paper sm:inline-flex"
                >
                  <Sparkles size={14} aria-hidden="true" />
                  Join
                </Link>
            {address ? (
              <button
                type="button"
                aria-label="Account menu"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className="focus-ring inline-flex h-10 items-center rounded-full transition hover:opacity-90"
              >
                <WalletAvatar address={address} size={36} />
              </button>
            ) : (
              <WalletButton className="h-9 px-3 text-[12px]" />
            )}
          </div>
        </div>
      </header>

          {menuOpen && (
            <div className="fixed inset-x-0 top-[64px] z-40 border-b border-line bg-ink/95 px-6 pb-5 pt-2 backdrop-blur-xl lg:hidden">
              <form onSubmit={search} className="relative mb-3 md:hidden" role="search">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
                <input data-bare value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search collections, items and creators" aria-label="Search collections, items and creators" className="h-11 w-full rounded-xl border border-line bg-surface pl-11 pr-4 text-[13.5px] text-paper outline-none placeholder:text-faint" />
              </form>
              <nav className="grid gap-0.5" aria-label="Menu">
                {primary.map(({ label, href, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}
                    className="focus-ring flex items-center gap-3 rounded-xl px-2 py-2.5 text-[15px] font-medium text-paper transition hover:bg-paper/[.05]"
                  >
                    <Icon size={18} aria-hidden="true" className="text-mute" />
                    {label}
                  </Link>
                ))}
                <div className="my-2 h-px bg-line" />
                {siteLinks.map(({ label, href, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMenuOpen(false)}
                    className="focus-ring flex items-center gap-3 rounded-xl px-2 py-2.5 text-[14px] text-body transition hover:bg-paper/[.05] hover:text-paper"
                  >
                    <Icon size={16} aria-hidden="true" className="text-faint" />
                    {label}
                  </Link>
                ))}
                <Link
                  href="/app"
                  onClick={() => setMenuOpen(false)}
                  className="btn btn-light mt-3 h-11 text-[13px]"
                >
                  <Sparkles size={16} aria-hidden="true" />
                  Join PLUCO
                </Link>
              </nav>
            </div>
          )}

          {open && (
            <div className="fixed inset-0 z-[60]">
          <button
            type="button"
            aria-label="Close account drawer"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-[2px]"
          />
          <aside
            aria-label="Account"
            className="fixed bottom-0 right-0 top-0 z-[61] flex w-[min(100%,320px)] flex-col border-l border-line bg-surface px-6 py-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <WalletAvatar address={address ?? ""} size={40} />
                <div>
                  <p className="text-[15px] font-semibold text-paper">pluco</p>
                  <p className="mt-0.5 font-mono text-[11px] text-mute">
                    {address ? address.slice(0, 6) + "…" + address.slice(-4) : "No wallet yet"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close account drawer"
                onClick={() => setOpen(false)}
                className="focus-ring inline-flex h-8 w-8 items-center justify-center rounded-full text-mute transition hover:text-paper"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <nav className="mt-8 grid gap-1" aria-label="Account">
              {accountLinks.map((item) => (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-2 py-3 text-[15px] text-paper transition hover:bg-paper/[.05]"
                >
                  <item.icon size={18} strokeWidth={1.6} aria-hidden="true" />
                  {item.label}
                </Link>
              ))}
            </nav>
          </aside>
        </div>
      )}
    </>
  );
}
