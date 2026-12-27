"use client";

import Link from "next/link";
import { Compass, RefreshCw, TriangleAlert } from "lucide-react";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main>
      <section className="wrap flex flex-col items-center py-24 text-center">
        <p className="eyebrow flex items-center gap-2"><TriangleAlert size={13} aria-hidden="true" /> Something broke</p>
        <h1 className="mt-4 text-balance text-[32px] leading-[1.08] sm:text-[42px]">This page hit a snag.</h1>
        <p className="mt-4 max-w-[440px] text-[14px] leading-7 text-mute">
          Nothing onchain was affected. Try again, or head back to the market.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={reset} className="btn btn-light h-11 px-5 text-[13.5px]"><RefreshCw size={14} aria-hidden="true" /> Try again</button>
          <Link href="/explore" className="btn-secondary h-11 px-5 text-[13.5px]"><Compass size={14} aria-hidden="true" /> Explore the market</Link>
        </div>
      </section>
    </main>
  );
}
