"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { ArrowLeft, Check, Eye, EyeOff, KeyRound, Loader2, LogIn, UserPlus, Wallet } from "lucide-react";
import { Logo } from "../layout/logo";
import { Circuitry } from "@/components/ui/circuitry";
import { WalletButtons } from "@/components/account/wallet-buttons";
import { useWallet, shortAddress } from "@/components/account/wallet-provider";
import { nextFromSearch, validatedNextPath } from "@/components/creator/batch-c-core";

type Mode = "signin" | "signup" | "reset";

type RouteRole = "browse" | "write";

/**
 * Write surfaces: routes that create, publish or manage assets. Only these
 * require an account. Profiles are NOT gated: /profile/view?address=… is a
 * public view of any address, and your own profile works the same way once
 * a wallet is connected (the page itself prompts when no address is known).
 * "/app/wallet" (the in-app Portfolio) is listed explicitly so it is
 * gated while the rest of /app stays public. "/wallet" is deliberately
 * NOT gated: it is the legacy device-wallet recovery page, and recovering
 * funds from a seed phrase / passphrase must never require first creating
 * a Supabase account.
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

/** Supabase's raw "Invalid login credentials" is hostile; say something human instead. */
function friendlyAuthError(raw: string): string {
  if (raw === "Invalid login credentials") {
    return "That email and password combination does not match. Try again or reset your password.";
  }
  return raw;
}

/**
 * Account gate: browsing is public. Signed-out visitors can read the whole
 * marketplace — listings, collections, items, activity, the app pages, the
 * legacy-wallet recovery page (/wallet) and the marketing pages; only the
 * write surfaces (launch, mint, studio, sell, claims, portfolio) show the
 * two-step gate: step 1 a wallet, step 2 the PLUCO
 * account. Sessions are handled by Supabase Auth.
 */
export function AccountGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { account: walletAccount } = useWallet();
  const writeRoute = routeRole(pathname) === "write";
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // Validated return destination: explicit ?next= wins, else the gated page
  // itself. Email confirm/reset links carry it so users land back here.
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
    if (!session || !nextPath) return;
    const here = window.location.pathname + window.location.search;
    if (nextPath !== here && new URLSearchParams(window.location.search).has("next")) {
      window.location.replace((process.env.NEXT_PUBLIC_BASE_PATH || "") + nextPath);
    }
  }, [session, nextPath]);
  const emailRedirect = () =>
    window.location.origin + (process.env.NEXT_PUBLIC_BASE_PATH || "") +
    (nextPath ?? validatedNextPath(window.location.pathname, "/"));

  useEffect(() => {
    let live = true;
    let unsubscribe: (() => void) | null = null;
    const sessionTimeout = window.setTimeout(() => {
      if (live) {
        setError("We couldn't restore your session. Please sign in again.");
        setReady(true);
      }
    }, 8000);

    // Supabase Auth is loaded on demand so its client library is an async
    // chunk instead of part of every page's initial JS.
    void import("@/lib/supabase")
      .then(({ supabaseBrowser }) => {
        if (!live) return;
        const supabase = supabaseBrowser();
        void supabase.auth
          .getSession()
          .then(({ data, error: sessionError }) => {
            if (!live) return;
            if (sessionError) {
              setError("We couldn't restore your session. Please sign in again.");
            }
            setSession(data.session);
            setReady(true);
          })
          .catch(() => {
            if (!live) return;
            setError("We couldn't restore your session. Please sign in again.");
            setReady(true);
          })
          .finally(() => {
            window.clearTimeout(sessionTimeout);
          });

        // A password-reset email lands here with a recovery session; without
        // this branch there is nowhere to actually choose the new password.
        if (window.location.hash.includes("type=recovery")) queueMicrotask(() => { if (live) setRecovery(true); });

        const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
          if (!live) return;
          if (event === "PASSWORD_RECOVERY") setRecovery(true);
          setSession(next);
          setReady(true);
          setError(null);
        });
        unsubscribe = () => sub.subscription.unsubscribe();
      })
      .catch(() => {
        if (!live) return;
        window.clearTimeout(sessionTimeout);
        setError("We couldn't restore your session. Please sign in again.");
        setReady(true);
      });

    return () => {
      live = false;
      window.clearTimeout(sessionTimeout);
      unsubscribe?.();
    };
  }, []);

  async function submitRecovery(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword.length < 6) {
      setError("Use at least 6 characters for the new password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const { supabaseBrowser } = await import("@/lib/supabase");
      const { error: updateError } = await supabaseBrowser().auth.updateUser({ password: newPassword });
      if (updateError) {
        setError(friendlyAuthError(updateError.message));
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      // Drop the recovery tokens from the URL right away, not only when
      // the user clicks through: they must not linger in history/shares.
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setMessage("Password updated. You are signed in.");
    } catch (cause) {
      setError(cause instanceof Error ? friendlyAuthError(cause.message) : "We couldn't update your password. Try the reset link again.");
    } finally {
      setBusy(false);
    }
  }

  function exitRecovery() {
    setRecovery(false);
    setMessage(null);
    setError(null);
    setNewPassword("");
    setConfirmPassword("");
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (nextPath && nextPath !== window.location.pathname) {
      window.location.replace((process.env.NEXT_PUBLIC_BASE_PATH || "") + nextPath);
    }
  }

  if (recovery) {
    return (
      <main className="gate-shell relative grid min-h-screen place-items-center overflow-hidden bg-ink px-5 py-16 text-paper">
        <Circuitry variant="gate" />
        <div className="relative z-10 w-full max-w-[420px]">
          <div className="flex justify-center"><Logo /></div>
          <div className="glass mt-9 rounded-[1.5rem] p-7 sm:p-9">
            <p className="eyebrow">Your account</p>
            <h1 className="mt-3 text-[28px] leading-[1.1]">Choose a new password.</h1>
            <p className="mt-3 text-[13px] leading-6 text-mute">
              You followed a password-reset link. Set the new password for your PLUCO account below.
            </p>
            {message ? (
              <>
                <p role="status" className="mt-5 text-[13px] leading-6 text-paper">{message}</p>
                <button
                  type="button"
                  onClick={exitRecovery}
                  className="focus-ring mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-paper text-[13px] font-semibold text-ink transition hover:bg-white"
                >
                  <LogIn size={14} aria-hidden="true" /> Continue to PLUCO
                </button>
              </>
            ) : (
              <form onSubmit={submitRecovery} className="mt-7 grid gap-3">
                <label className="grid gap-1.5 text-[12px] text-mute">
                  New password
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="focus-ring h-12 rounded-xl border border-line-strong bg-transparent px-4 text-[14px] text-paper outline-none transition placeholder:text-mute hover:border-paper/40"
                    placeholder="At least 6 characters"
                  />
                </label>
                <label className="grid gap-1.5 text-[12px] text-mute">
                  Repeat new password
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="focus-ring h-12 rounded-xl border border-line-strong bg-transparent px-4 text-[14px] text-paper outline-none transition placeholder:text-mute hover:border-paper/40"
                    placeholder="Repeat the new password"
                  />
                </label>
                {error && <p role="alert" className="text-[12px] leading-6 text-gold">{error}</p>}
                <button
                  type="submit"
                  disabled={busy}
                  className="focus-ring mt-2 flex h-12 items-center justify-center gap-2 rounded-full bg-paper text-[13px] font-semibold text-ink transition hover:bg-white active:translate-y-px disabled:opacity-60"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <KeyRound size={14} aria-hidden="true" />}
                  Set new password
                </button>
              </form>
            )}
            <div className="mt-6 flex justify-center border-t border-line pt-5">
              <Link
                href="/"
                onClick={exitRecovery}
                className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] text-faint transition hover:text-paper"
              >
                <ArrowLeft size={13} /> Cancel and return to the site
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (session) return <>{children}</>;
  if (!writeRoute) return <>{children}</>;

  if (!ready) {
    return (
      <main className="grid min-h-screen place-items-center bg-ink px-5 text-paper">
        <p className="eyebrow flex items-center gap-2">
          <Loader2 size={13} className="animate-spin" /> Checking account…
        </p>
      </main>
    );
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setMessage(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const supabase = (await import("@/lib/supabase")).supabaseBrowser();
      if (mode === "reset") {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          // Land back on the validated destination (this gated page), where
          // the recovery form renders; never an unvalidated URL.
          { redirectTo: emailRedirect() },
        );
        if (resetError) {
          setError(friendlyAuthError(resetError.message));
          return;
        }
        setMessage("Check your email for a reset link. It returns you to " + destinationLabel(pathname) + " to choose a new password.");
        return;
      }

      const creds = { email: email.trim(), password };
      const result =
        mode === "signin"
          ? await supabase.auth.signInWithPassword(creds)
          : await supabase.auth.signUp({
              ...creds,
              options: { emailRedirectTo: emailRedirect() },
            });
      if (result.error) {
        setError(friendlyAuthError(result.error.message));
        return;
      }
      if (mode === "signup" && !result.data.session) {
        setMessage("Check your email to confirm your creator account — the confirmation link returns you to " + destinationLabel(pathname) + ".");
        setMode("signin");
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? friendlyAuthError(cause.message)
          : "We couldn't reach the account service. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const destination = destinationLabel(pathname);
  const heading =
    mode === "signin"
      ? "Sign in to " + destination + "."
      : mode === "signup"
        ? "Create your account for " + destination + "."
        : "Reset your password.";
  const intro =
    mode === "reset"
      ? "Enter your email and we'll send you a link to choose a new password."
      : destination + " needs two separate things, in either order: wallet sign-in for onchain actions, and a PLUCO creator account for artwork uploads. Neither replaces the other, and you can do the creator account first.";

  return (
    <main className="gate-shell relative grid min-h-screen place-items-center overflow-hidden bg-ink px-5 py-16 text-paper">
      <Circuitry variant="gate" />
      <div className="relative z-10 w-full max-w-[460px]">
        <div className="flex justify-center">
          <Logo />
        </div>

        <div className="glass mt-9 rounded-[1.5rem] p-7 sm:p-9">
          <p className="eyebrow">Your account</p>
          <h1 className="mt-3 text-[28px] leading-[1.1]">{heading}</h1>
          <p className="mt-3 text-[13px] leading-6 text-mute">{intro}</p>

          {mode !== "reset" ? (
            <section aria-label="Wallet sign-in" className="mt-7">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-paper">
                <Wallet size={14} aria-hidden="true" /> Wallet sign-in {walletAccount ? "· done" : ""}
              </h2>
              <p className="mt-1.5 text-[12px] leading-6 text-mute">
                This is wallet sign-in only — it controls funds and signing, and is
                NOT your PLUCO creator account below. Continue with email or Google
                and a wallet is created for you, synced across devices; a passkey
                works only if you already added one to that wallet sign-in. Or
                connect a wallet app you already use.
              </p>
              {walletAccount ? (
                <p role="status" className="mt-3 flex min-w-0 items-center gap-2 border border-line-strong px-4 py-3 text-[13px] text-paper">
                  <Check size={14} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">Wallet connected · {shortAddress(walletAccount)}</span>
                </p>
              ) : (
                <WalletButtons className="mt-3" intent={mode === "signup" ? "signup" : "login"} />
              )}
            </section>
          ) : null}

          {mode !== "reset" ? (
            <div className="mt-7 border-t border-line pt-6">
              <h2 className="text-[13px] font-semibold text-paper">PLUCO creator account</h2>
              <p className="mt-1.5 text-[12px] leading-6 text-mute">
                A separate email-and-password account (you may use the same email as
                wallet sign-in, but the passwords and systems are different). It is
                needed for artwork uploads and keeps your creator work tied to you;
                it never controls your wallet or funds. Signing in here does not
                require connecting a wallet first.
              </p>
            </div>
          ) : null}

          <form onSubmit={submit} className="mt-5 grid gap-3">
            <label className="grid gap-1.5 text-[12px] text-mute">
              Email
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="focus-ring h-12 rounded-xl border border-line-strong bg-transparent px-4 text-[14px] text-paper outline-none transition placeholder:text-mute hover:border-paper/40"
                placeholder="you@example.com"
              />
            </label>
            {mode !== "reset" && (
              <label className="grid gap-1.5 text-[12px] text-mute">
                Password
                <span className="relative block">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={6}
                    autoComplete={mode === "signin" ? "current-password" : "new-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="focus-ring h-12 w-full rounded-xl border border-line-strong bg-transparent px-4 pr-12 text-[14px] text-paper outline-none transition placeholder:text-mute hover:border-paper/40"
                    placeholder="At least 6 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="touch-target focus-ring absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-faint transition hover:text-paper"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
              </label>
            )}
            {mode === "signin" && (
              <button
                type="button"
                onClick={() => switchMode("reset")}
                className="focus-ring inline-flex min-h-11 items-center justify-self-end rounded-full px-2 text-[12px] text-faint underline-offset-4 transition hover:text-paper hover:underline"
              >
                Forgot password?
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="focus-ring mt-2 flex h-12 items-center justify-center gap-2 rounded-full bg-paper text-[13px] font-semibold text-ink transition hover:bg-white active:translate-y-px disabled:opacity-60"
            >
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                : mode === "signin" ? <LogIn size={14} aria-hidden="true" />
                : mode === "signup" ? <UserPlus size={14} aria-hidden="true" />
                : <KeyRound size={14} aria-hidden="true" />}
              {mode === "signin"
                ? "Sign in to creator account"
                : mode === "signup"
                  ? "Create creator account"
                  : "Send reset link"}
            </button>
          </form>

          {message && (
            <p role="status" className="mt-4 text-[12px] leading-6 text-mute">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 text-[12px] leading-6 text-gold">
              {error}
            </p>
          )}

          <div className="mt-6 flex items-start justify-between gap-3 border-t border-line pt-5">
            <button
              type="button"
              onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
              className="focus-ring flex min-h-11 flex-1 items-center text-left text-[12px] leading-6 text-faint underline-offset-4 hover:text-paper hover:underline"
            >
              {mode === "signin"
                ? "New to PLUCO? Create an account"
                : mode === "signup"
                  ? "Already have an account? Sign in"
                  : "Back to sign in"}
            </button>
          </div>
        </div>

        <div className="mt-6 flex justify-center">
          <Link
            href="/"
            className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] text-faint transition hover:text-paper"
          >
            <ArrowLeft size={13} /> Back to the site
          </Link>
        </div>
      </div>
    </main>
  );
}
