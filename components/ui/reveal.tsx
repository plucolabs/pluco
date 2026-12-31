"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Scroll-reveal wrapper: fade-up (opacity 0 / translateY 26px to rest
 * over .65s, once) via IntersectionObserver + CSS.
 *
 * No flash, no trap:
 * - Content renders visible on the server and stays visible with JS off
 *   or reduced motion preferred.
 * - The hidden state is applied in a layout effect (before paint after
 *   hydration) and only to content still below the viewport; anything
 *   already on screen (or scrolled past via an anchor) is shown as-is,
 *   so visible content never blinks out and back in.
 * - While hidden the subtree is inert and visibility:hidden (CSS), so
 *   links inside cannot be tabbed to or read out before they appear.
 * - rootMargin is 0: reveal starts when the element actually enters,
 *   never held back by a negative margin that could strand short
 *   viewports with permanently hidden content. A safety timeout shows
 *   it regardless.
 */
export function Reveal({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = node.getBoundingClientRect();
    if (rect.top < window.innerHeight) return; // on screen or above: never hide
    node.classList.add("reveal-hidden");
    node.inert = true;
    const show = () => {
      node.classList.remove("reveal-hidden");
      node.classList.add("reveal-shown");
      node.inert = false;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          show();
          observer.disconnect();
        }
      },
      { rootMargin: "0px" },
    );
    observer.observe(node);
    const safety = window.setTimeout(() => { show(); observer.disconnect(); }, 2500);
    return () => {
      window.clearTimeout(safety);
      observer.disconnect();
      // Unmount/remount must never leave content inert or hidden.
      node.classList.remove("reveal-hidden");
      node.inert = false;
    };
  }, []);

  return (
    <div ref={ref} className={`${className} reveal`}>
      {children}
    </div>
  );
}
