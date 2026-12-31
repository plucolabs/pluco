import Link from "next/link";
import { Compass, Home, SearchX } from "lucide-react";

export default function NotFound() {
  return (
    <main className="grid min-h-[calc(100dvh-56px)] place-items-center px-6 pt-24 pb-24">
      <div className="text-center">
        <p className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-[.3em] text-paper"><SearchX size={14} aria-hidden="true" /> 404</p>
        <h1 className="mt-6 text-5xl font-semibold sm:text-7xl">Nothing owned here.</h1>
        <p className="mx-auto mt-5 max-w-md text-base leading-7 text-body">The page you were looking for isn&apos;t part of this collection.</p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/" className="focus-ring inline-flex min-h-12 items-center rounded-full bg-paper px-6 text-sm font-semibold text-ink">
            <Home size={14} className="mr-2" aria-hidden="true" /> Back to home
          </Link>
          <Link href="/explore" className="btn-secondary focus-ring h-12 px-6 text-sm">
            <Compass size={14} aria-hidden="true" /> Explore the market
          </Link>
        </div>
      </div>
    </main>
  );
}
