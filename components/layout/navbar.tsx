"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Brush,
  Check,
  CircleUser,
  Compass,
  Copy,
  Users,
  Heart,
  Info,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  Palette,
  Plus,
  ScrollText,
  Search,
  Settings,
  Trophy,
  Wallet,
  X, ArrowRightLeft } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { WalletButton } from "../account/wallet-button";
// Alerts (activity polling) and search results (catalog reads) are
// split out of the header bundle: search loads on first focus/query,
// alerts as its own chunk behind a same-size placeholder.
const AlertsButton = dynamic(() => import("./alerts-button").then((m) => m.AlertsButton), {
  ssr: false,
  loading: () => <span aria-hidden="true" className="inline-flex h-11 w-10 sm:w-11" />,
});
const SearchResults = dynamic(() => import("./search-results").then((m) => m.SearchResults), { ssr: false });
import { WalletAvatar } from "../account/wallet-avatar";
import { useWallet } from "../account/wallet-provider";
import { searchPatternRoutes } from "@/lib/search-core";

const primary = [
  { label: "Explore", href: "/explore", icon: Compass },
  { label: "Collections", href: "/collections", icon: LayoutGrid },
  { label: "Rankings", href: "/rankings", icon: Trophy },
  { label: "Trade", href: "/trade", icon: ArrowRightLeft },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Create", href: "/studio", icon: Plus },
] as const;

const siteLinks = [
  { label: "For creators", href: "/creators", icon: Palette },
  { label: "About", href: "/about", icon: Info },
  { label: "Protocol", href: "/protocol", icon: ScrollText },
  { label: "Docs", href: "/docs", icon: BookOpen },
] as const;

// Explore/Activity already live in the primary nav and mobile menu, so the
// account drawer stays account-only, in this order.
const accountLinks = [
  { label: "Profile", href: "/profile/view", icon: CircleUser },
  { label: "Creator Studio", href: "/studio", icon: Brush },
  { label: "Portfolio", href: "/app/wallet", icon: Wallet },
  { label: "Watchlist", href: "/watchlist", icon: Heart },
  { label: "Community", href: "/community", icon: Users },
  { label: "Account", href: "/connect", icon: Settings },
];

export function Navbar() {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeOption, setActiveOption] = useState(-1);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { account, activeName, onBase, chainId, error: walletError, switchToBase, disconnect } = useWallet();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerOpenerRef = useRef<HTMLElement | null>(null);
  const router = useRouter();
  const pathname = usePathname();

  const address = account;

  function search(event: React.FormEvent) {
    event.preventDefault();
    const value = query.trim();
    setOpen(false);
    setMenuOpen(false);
    setQuery("");
    // Pasted "<contract>:<tokenId>" opens the item and a bare address
    // opens its collection (the dropdown's first direct route), instead
    // of dumping the pattern into Explore as text.
    const pattern = value ? searchPatternRoutes(value) : null;
    router.push(pattern?.[0]?.href ?? (value ? "/explore/?q=" + encodeURIComponent(value) : "/explore/"));
  }

  /** Combobox keys for both search inputs: arrows move the highlighted
   *  option, Enter opens it, Escape closes the list (focus stays). */
  function searchKeyDown(listId: string) {
    return (event: React.KeyboardEvent<HTMLInputElement>) => {
      const options = Array.from(document.querySelectorAll<HTMLElement>("#" + listId + ' [role="option"]'));
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!options.length) return;
        event.preventDefault();
        setSearchFocused(true);
        setActiveOption((current) => {
          const next = event.key === "ArrowDown"
            ? Math.min(options.length - 1, current + 1)
            : Math.max(-1, current - 1);
          options[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (event.key === "Enter" && activeOption >= 0 && options[activeOption]) {
        event.preventDefault();
        options[activeOption].click();
      } else if (event.key === "Escape") {
        setSearchFocused(false);
        setActiveOption(-1);
      }
    };
  }

  useEffect(() => {
    if (!open) return;
    drawerOpenerRef.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const drawer = drawerRef.current;
    drawer?.querySelector<HTMLElement>("button, a[href]")?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
      if (event.key === "Tab" && drawer) {
        const focusable = Array.from(
          drawer.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"),
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      if (drawerOpenerRef.current?.isConnected) drawerOpenerRef.current.focus();
    };
  }, [open]);

      useEffect(() => {
        if (!menuOpen) return;
        // Move focus into the menu (container, so no keyboard pops up
        // on mobile) and return it to the menu button on Escape.
        menuRef.current?.focus();
        function onKeyDown(event: KeyboardEvent) {
          if (event.key === "Escape") {
            setMenuOpen(false);
            menuButtonRef.current?.focus();
          }
        }
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
      }, [menuOpen]);

      useEffect(() => {
        let live = true;
        let unsubscribe: (() => void) | null = null;
        // Supabase Auth loads on demand so its client library is an async
        // chunk instead of part of every page's initial JS.
        void import("@/lib/supabase").then(({ supabaseBrowser }) => {
          if (!live) return;
          const supabase = supabaseBrowser();
          void supabase.auth.getSession()
            .then(({ data }) => { if (live) setAccountEmail(data.session?.user.email ?? null); })
            .catch(() => { if (live) setAccountEmail(null); });
          const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
            if (live) setAccountEmail(session?.user.email ?? null);
          });
          unsubscribe = () => sub.subscription.unsubscribe();
        }).catch(() => { if (live) setAccountEmail(null); });
        return () => {
          live = false;
          unsubscribe?.();
        };
      }, []);

      async function copyAddress() {
        if (!address) return;
        setCopyFailed(false);
        try {
          await navigator.clipboard.writeText(address);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopyFailed(true);
        }
      }

      async function signOutAccount() {
        setSignOutError(null);
        try {
          const { supabaseBrowser } = await import("@/lib/supabase");
          const { error } = await supabaseBrowser().auth.signOut();
          if (error) {
            setSignOutError(error.message);
            return;
          }
          setAccountEmail(null);
          setOpen(false);
        } catch {
          setSignOutError("Could not sign out. Check your connection and try again.");
        }
      }

      return (
        <>
          {/* z-[90] lifts the whole header stacking context (including the
              wallet panel inside it) above hero z-10 wrappers; the account
              drawer below sits higher still at z-[110]. */}
          <header className="fixed inset-x-0 top-0 z-[90] border-b border-line bg-ink/95 backdrop-blur-xl">
        <div className="wrap relative flex h-[64px] items-center gap-2 px-[12px] min-[400px]:px-[18px] sm:gap-5 sm:px-6">
          <div className="flex min-w-0 items-center">
            <Logo small />
          </div>

          <form
            onSubmit={search}
            onBlur={(event) => {
              // Focus-within: keep results open while focus is anywhere
              // inside the form (input, clear button, an option).
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setSearchFocused(false);
                setActiveOption(-1);
              }
            }}
            className="glass relative hidden min-w-[220px] flex-1 items-center rounded-xl border border-line md:flex" role="search">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
            <input
              data-bare
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActiveOption(-1); }}
              onFocus={() => setSearchFocused(true)}
              onKeyDown={searchKeyDown("navbar-search-results")}
              placeholder="Search tokens, collections and items"
              aria-label="Search tokens, collections and items"
              role="combobox"
              aria-expanded={searchFocused && query.trim().length >= 2}
              aria-controls="navbar-search-results"
              aria-activedescendant={activeOption >= 0 ? "navbar-search-results-option-" + activeOption : undefined}
              aria-autocomplete="list"
              className="h-11 w-full rounded-xl pl-11 pr-11 text-[13.5px] text-paper outline-none placeholder:text-mute"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="touch-target focus-ring absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-faint transition hover:text-paper"
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : null}
            {searchFocused && query.trim().length >= 2 ? (
              <SearchResults id="navbar-search-results" activeIndex={activeOption} query={query} onNavigate={() => { setSearchFocused(false); setActiveOption(-1); setQuery(""); }} />
            ) : null}
          </form>

          <nav className="hidden shrink-0 items-center gap-0.5 xl:flex" aria-label="Primary">
            {primary.map(({ label, href, icon: Icon }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-[13.5px] font-semibold transition hover:bg-paper/[.06] hover:text-paper ${active ? "text-paper" : "text-body"}`}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex min-w-0 items-center justify-end gap-1 sm:gap-2">
                <button
                  ref={menuButtonRef}
                  type="button"
                  aria-label={menuOpen ? "Close menu" : "Open menu"}
                  aria-haspopup="true"
                  aria-controls="navbar-mobile-menu"
                  aria-expanded={menuOpen}
                  onClick={() => { setOpen(false); setMenuOpen((value) => !value); }}
                  className="touch-target glass focus-ring inline-flex h-9 w-9 items-center justify-center rounded-full text-paper xl:hidden"
                >
                  {menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
                </button>
            <AlertsButton account={address} />
            {address ? (
              <button
                type="button"
                aria-label="Account menu"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => { setMenuOpen(false); setOpen((value) => !value); }}
                className="focus-ring inline-flex h-11 min-w-11 items-center justify-center rounded-full transition hover:opacity-90"
              >
                <WalletAvatar address={address} size={36} />
              </button>
            ) : (
              <WalletButton className="px-2.5 text-[11.5px] min-[400px]:px-3 min-[400px]:text-[12px]" />
            )}
          </div>
        </div>
      </header>

          {menuOpen && (
            <div ref={menuRef} id="navbar-mobile-menu" tabIndex={-1} aria-label="Menu" className="fixed inset-x-0 top-[52px] z-[80] outline-none max-h-[calc(100dvh-52px)] overflow-y-auto overscroll-contain border-b border-line bg-ink/95 px-[18px] pb-5 pt-2 backdrop-blur-xl sm:top-[64px] sm:max-h-[calc(100dvh-64px)] sm:px-6 xl:hidden">
              <form onSubmit={search} className="glass relative mb-3 flex items-center rounded-xl border border-line md:hidden" role="search">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
                <input data-bare value={query} onChange={(e) => { setQuery(e.target.value); setActiveOption(-1); }} onKeyDown={searchKeyDown("navbar-mobile-search-results")} placeholder="Search tokens, collections and items" aria-label="Search tokens, collections and items" role="combobox" aria-expanded={query.trim().length >= 2} aria-controls="navbar-mobile-search-results" aria-activedescendant={activeOption >= 0 ? "navbar-mobile-search-results-option-" + activeOption : undefined} aria-autocomplete="list" className="h-11 w-full rounded-xl pl-11 pr-11 text-[13.5px] text-paper outline-none placeholder:text-mute" />
                {query ? <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="touch-target focus-ring absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-faint hover:text-paper"><X size={14} aria-hidden="true" /></button> : null}
              </form>
              {query.trim().length >= 2 ? (
                <SearchResults id="navbar-mobile-search-results" activeIndex={activeOption} query={query} variant="inline" onNavigate={() => { setMenuOpen(false); setActiveOption(-1); setQuery(""); }} />
              ) : null}
              <nav className="grid gap-0.5" aria-label="Menu">
                {primary.map(({ label, href, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}
                    className="focus-ring flex min-h-11 items-center gap-3 rounded-xl px-2 py-2.5 text-[15px] font-medium text-paper transition hover:bg-paper/[.05]"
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
                    className="focus-ring flex min-h-11 items-center gap-3 rounded-xl px-2 py-2.5 text-[14px] text-body transition hover:bg-paper/[.05] hover:text-paper"
                  >
                    <Icon size={16} aria-hidden="true" className="text-faint" />
                    {label}
                  </Link>
                ))}
                {!address ? (
                  <Link
                    href="/connect"
                    onClick={() => setMenuOpen(false)}
                    className="focus-ring mt-3 flex h-11 items-center justify-center gap-2 rounded-full bg-paper text-[13px] font-semibold text-ink transition hover:bg-paper/85"
                  >
                    <LogIn size={15} aria-hidden="true" />
                    Log in / Sign up
                  </Link>
                ) : null}
              </nav>
            </div>
          )}

          {open && (
            <div className="fixed inset-0 z-[110]">
          <button
            type="button"
            aria-label="Close account drawer"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-[2px]"
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Account"
            className="fixed bottom-0 right-0 top-0 z-[111] flex w-[min(100%,320px)] flex-col overflow-y-auto overscroll-contain border-l border-line bg-ink px-6 py-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <WalletAvatar address={address ?? ""} size={40} />
                <div className="min-w-0">
                  <p className="break-words text-[15px] font-semibold text-paper">{activeName || "Wallet"}</p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-mute" title={address ?? undefined}>
                    {address ? address.slice(0, 6) + "…" + address.slice(-4) : "No wallet yet"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">{address ? (onBase ? "Base" : chainId === null ? "Network unknown" : "Wrong network") : ""}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close account drawer"
                onClick={() => setOpen(false)}
                className="touch-target focus-ring inline-flex h-8 w-8 items-center justify-center rounded-full text-mute transition hover:text-paper"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {address ? (
              <div className="mt-5 min-w-0">
                <p className="break-all font-mono text-[11px] leading-5 text-mute">{address}</p>
                <button
                  type="button"
                  onClick={() => void copyAddress()}
                  className="focus-ring mt-2 inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-3.5 text-[12px] font-medium text-paper transition hover:bg-paper/[.06]"
                >
                  {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {copied ? "Copied" : "Copy address"}
                </button>
                {copyFailed ? (
                  <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                    Copy is unavailable in this browser. Select the address above to copy it manually.
                  </p>
                ) : null}
                {!onBase ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSwitchError(null);
                      void switchToBase().catch((cause: unknown) =>
                        setSwitchError(cause instanceof Error ? cause.message : "Could not switch to Base."));
                    }}
                    className="focus-ring mt-3 flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-3 text-left text-[14px] text-gold transition hover:bg-paper/[.05]"
                  >
                    <AlertTriangle size={17} aria-hidden="true" className="shrink-0" />
                    {chainId === null ? "Network unknown — switch to Base" : "Wrong network — switch to Base"}
                  </button>
                ) : null}
                {switchError || walletError ? (
                  <p role="alert" className="mt-2 text-[11px] leading-5 text-gold">
                    {switchError || walletError}
                  </p>
                ) : null}
              </div>
            ) : null}

            <nav className="mt-6 grid gap-1" aria-label="Account">
              {accountLinks.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className="flex min-w-0 items-center gap-3 rounded-xl px-2 py-3 text-[15px] text-paper transition hover:bg-paper/[.05]"
                  >
                    <item.icon size={18} strokeWidth={1.6} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <div className="mt-auto border-t border-line pt-4">
              {address ? (
                <button
                  type="button"
                  onClick={() => {
                    disconnect();
                    setOpen(false);
                  }}
                  className="focus-ring flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-3 text-left text-[14px] text-body transition hover:bg-paper/[.05] hover:text-paper"
                >
                  <LogOut size={17} aria-hidden="true" className="shrink-0" />
                  Disconnect wallet
                </button>
              ) : null}
              {accountEmail ? (
                <div className="mt-1 border-t border-line pt-3">
                  <p className="break-all px-2 text-[11px] text-mute" title={accountEmail}>
                    PLUCO account · {accountEmail}
                  </p>
                  {signOutError ? (
                    <p role="alert" className="px-2 pt-1 text-[11px] leading-5 text-gold">{signOutError}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void signOutAccount()}
                    className="focus-ring flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-3 text-left text-[14px] text-body transition hover:bg-paper/[.05] hover:text-paper"
                  >
                    <LogOut size={17} aria-hidden="true" className="shrink-0" />
                    Sign out of PLUCO account
                  </button>
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
