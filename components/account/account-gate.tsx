"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Wallet } from "lucide-react";
import { Logo } from "../layout/logo";
import { Circuitry } from "@/components/ui/circuitry";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { useWallet } from "@/components/account/wallet-provider";
import { nextFromSearch, validatedNextPath } from "@/components/creator/batch-c-core";

type RouteRole = "browse" | "write";

/**
 * Write surfaces: routes that create, publish or manage assets. Only these
 * require a signed-in account. Profiles are NOT gated: /profile/view?address=…
 * is a public view of any address, and your own profile works the same way
 * once a wallet is connected (the page itself prompts when no address is
 * known). "/app/wallet" (the in-app Portfolio) is listed explicitly so it is
 * gated while the rest of /app stays public. "/wallet" is deliberately
 * NOT gated: it is the legacy device-wallet recovery page, and recovering
 * funds from a seed phrase / passphrase must never require signing in.
 */
const WRITE_ROUTES = ["/launch", "/mint", "/studio", "/sell", "/claims", "/app/wallet"];

/**
 * Browse routes: the marketplace, marketing pages and every read surface.
 * Prefixes cover their children — "/items" matches /items/view and /items/<id>,
 * "/collections" matches /collections/aeryn and /collections/view, and "/app"
 * matches the in-app pages.
 */
const BROWSE_ROUTES = [
  "/",
  "/about",
  "/brand",
  "/community",
  "/contact",
  "/creators",
  "/docs",
  "/legal",
  "/protocol",
  "/verification",
  "/explore",
  "/marketplace",
  "/collections",
  "/items",
  "/activity",
  "/rankings",
  "/trade",
  "/connect",
  "/profile",
  "/app",
  "/wallet",
];

/** Human name of the gated destination, for the gate heading. */
const DESTINATION_LABELS: [string, string][] = [
  ["/launch", "Launch"],
  ["/mint", "Mint"],
  ["/studio", "Creator Studio"],
  ["/sell", "Sell"],
  ["/claims", "Claims"],
  ["/app/wallet", "Portfolio"],
];

function destinationLabel(pathname: string | null): string {
  if (!pathname) return "PLUCO";
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const [route, label] of DESTINATION_LABELS) {
    if (matchesRoute(path, route)) return label;
  }
  return "PLUCO";
}

/** Segment-aware match: "/items" matches "/items/<id>" but never "/itemsfoo". */
function matchesRoute(path: string, route: string): boolean {
  return path === route || path.startsWith(route + "/");
}

/**
 * Role of a route for account gating. Browsing the market is public; only the
 * write surfaces (launch, mint, studio, sell, claims, in-app portfolio) require a
 * signed-in account. Anything unlisted defaults to browse so read pages stay
 * public, while write routes must be added to WRITE_ROUTES explicitly.
 */
function routeRole(pathname: string | null): RouteRole {
  if (!pathname) return "browse";
  const path = pathname.replace(/\/+$/, "") || "/";
  // Exact write routes inside otherwise-public prefixes win over browse.
  if (path === "/app/wallet") return "write";
  if (WRITE_ROUTES.some((route) => matchesRoute(path, route))) return "write";
  if (BROWSE_ROUTES.some((route) => matchesRoute(path, route))) return "browse";
  return "browse";
}

/**
 * Account gate: browsing is public. Signed-out visitors can read the whole
 * marketplace — listings, collections, items, activity, the app pages, the
 * legacy-wallet recovery page (/wallet) and the marketing pages.
 *
 * PLUCO has one kind of account: the wallet. A Privy sign-in (email, Google
 * or passkey) creates the wallet for you, or a wallet app connects; either
 * way the same account collects and creates at will — there is no separate
 * creator account, no role and no approval gate. Write surfaces (launch,
 * mint, studio, sell, claims, portfolio) show this one gateway when no
 * wallet is signed in.
 */
export function AccountGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { account } = useWallet();
  const writeRoute = routeRole(pathname) === "write";
  // Validated return destination: explicit ?next= wins, else the gated page
  // itself.
  const [nextPath, setNextPath] = useState<string | null>(null);
  useEffect(() => {
    const fallback = validatedNextPath(
      window.location.pathname + window.location.search.replace(/[?&]next=[^&]*/g, ""),
      "/",
    );
    const resolved = nextFromSearch(window.location.search, fallback === "/connect/" || fallback === "/connect" ? "/" : fallback);
    queueMicrotask(() => setNextPath(resolved));
  }, []);
  // Signed in while a validated ?next= points elsewhere: go there.
  useEffect(() => {
    if (!account || !nextPath) return;
    const here = window.location.pathname + window.location.search;
    if (nextPath !== here && new URLSearchParams(window.location.search).has("next")) {
      window.location.replace((process.env.NEXT_PUBLIC_BASE_PATH || "") + nextPath);
    }
  }, [account, nextPath]);
  // The wallet is the account: disconnecting it ends the upload session it
  // was linked to on this browser, so the next wallet starts clean.
  const hadAccount = useRef<string | null>(null);
  useEffect(() => {
    if (account) {
      const previous = hadAccount.current;
      hadAccount.current = account;
      if (previous && previous.toLowerCase() !== account.toLowerCase()) {
        // Direct account switch (no signed-out gap): end the previous
        // wallet's Supabase session so it cannot go stale under the
        // new account. The sign-out is bound to the previous address,
        // so a session the new wallet already created is never cleared.
        void import("@/lib/wallet-session")
          .then(({ signOutWalletSupabaseSession }) => signOutWalletSupabaseSession(previous))
          .catch(() => undefined);
      }
      return;
    }
    const disconnected = hadAccount.current;
    if (!disconnected) return;
    hadAccount.current = null;
    // Bind the async sign-out to the wallet that disconnected, so it
    // can never clear a different wallet's session signed in meanwhile.
    void import("@/lib/wallet-session")
      .then(({ signOutWalletSupabaseSession }) => signOutWalletSupabaseSession(disconnected))
      .catch(() => undefined);
  }, [account]);

  if (account) return <>{children}</>;
  if (!writeRoute) return <>{children}</>;

  const destination = destinationLabel(pathname);

  return (
    <main className="gate-shell relative grid min-h-[100dvh] place-items-center overflow-hidden bg-ink px-5 py-16 text-paper">
      <Circuitry variant="gate" />
      <div className="relative z-10 w-full max-w-[460px]">
        <div className="flex justify-center">
          <Logo />
        </div>

        <div className="glass mt-9 rounded-[1.5rem] p-7 sm:p-9">
          <p className="eyebrow">Your account</p>
          <h1 className="mt-3 text-[24px] leading-[1.1]">Log in or sign up to {destination}.</h1>
          <p className="mt-3 text-[13px] leading-6 text-mute">
            One account for collecting and creating on PLUCO. Continue with email, Google
            or a passkey and a wallet is created for you, synced across devices — or
            connect a wallet app you already use. The same account collects and creates:
            there is no separate creator signup and no approval step.
          </p>

          <section aria-label="Wallet sign-in" className="mt-7">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-paper">
              <Wallet size={14} aria-hidden="true" /> Continue with your wallet
            </h2>
            <WalletButtons className="mt-3" />
          </section>

          <p className="mt-6 border-t border-line pt-5 text-[11px] leading-5 text-faint">
            Already had a PLUCO email and password account? Sign in above with the same
            email (or Google) — your wallet is created for you and it becomes your
            account. Artwork you uploaded before stays online at its existing public link,
            and your collections are tied to your wallet address either way.
          </p>

          <div className="mt-6 flex justify-center border-t border-line pt-5">
            <Link
              href="/"
              className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] text-faint transition hover:text-paper"
            >
              <ArrowLeft size={13} aria-hidden="true" /> Back to the site
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
