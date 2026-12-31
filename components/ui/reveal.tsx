"use client";

import { useEffect, useRef } from "react";

/**
 * Scroll-reveal wrapper: the same fade-up (opacity 0 / translateY 26px
 * to rest over .65s, once, 70px before entering) the old
 * animation-library version played, now IntersectionObserver + CSS so
 * about/brand/aeryn no longer ship an animation library. Content
 * renders visible on the server and stays visible with JS off or
 * reduced motion preferred; the hidden class is only applied
 * client-side, directly on the node, before observing.
 */
export function Reveal({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.classList.add("reveal-hidden");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          node.classList.remove("reveal-hidden");
          node.classList.add("reveal-shown");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -70px 0px" },
    );
    observer.observe(node);
    const safety = window.setTimeout(() => { node.classList.remove("reveal-hidden"); node.classList.add("reveal-shown"); observer.disconnect(); }, 2500);
    return () => { window.clearTimeout(safety); observer.disconnect(); };
  }, []);

  return (
    <div ref={ref} className={`${className} reveal`}>
      {children}
    </div>
  );
}
