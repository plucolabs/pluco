"use client";

/**
 * App-only bottom navigation: a glass pill over the app pages.
 * Home, Feed, Explore, Portfolio plus search. Search is distinct from
 * Explore: it opens Explore with its search field focused (or focuses it
 * in place when already there) instead of just landing on the same page.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Home, Rss, Search, Wallet } from "lucide-react";

const ITEMS = [
  { href: "/app", label: "Home", icon: Home },
  { href: "/app/feed", label: "Feed", icon: Rss },
  { href: "/app/explore", label: "Explore", icon: Compass },
  { href: "/app/wallet", label: "Portfolio", icon: Wallet },
] as const;

export function AppBottomNav() {
  const pathname = usePathname();
  // trailingSlash is on, so the app home reports "/app/", not "/app".
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const onExplore = normalizedPath === "/app/explore";

  function focusExploreSearch() {
    const input = document.getElementById("app-explore-search");
    input?.scrollIntoView({ block: "center", behavior: "smooth" });
    input?.focus({ preventScroll: true });
  }

  return (
    <nav aria-label="App" className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-3">
      <div className="glass pointer-events-auto flex items-center gap-1 rounded-full px-2 py-1.5">
        {ITEMS.map((item) => {
          const active = item.href === "/app"
            ? normalizedPath === "/app"
            : normalizedPath === item.href || normalizedPath.startsWith(item.href + "/");
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={
                active
                  ? "flex min-h-11 min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-full bg-white/10 px-2.5 py-1.5 text-[10px] text-paper sm:min-w-[68px] sm:px-3"
                  : "flex min-h-11 min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-full px-2.5 py-1.5 text-[10px] text-mute sm:min-w-[68px] sm:px-3"
              }
            >
              <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
        {onExplore ? (
          <button type="button" aria-label="Search artwork" onClick={focusExploreSearch} className="touch-target focus-ring grid h-9 w-9 place-items-center rounded-full bg-white/10 text-paper">
            <Search size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>
        ) : (
          <Link href="/app/explore/#search" aria-label="Search artwork" className="touch-target focus-ring grid h-9 w-9 place-items-center rounded-full bg-white/10 text-paper">
            <Search size={18} strokeWidth={1.6} aria-hidden="true" />
          </Link>
        )}
      </div>
    </nav>
  );
}
