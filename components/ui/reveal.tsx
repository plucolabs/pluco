"use client";

import { motion } from "framer-motion";
import { fadeUp } from "@/lib/motion";
import { MotionProvider } from "@/components/ui/motion-provider";

/**
 * Scroll-reveal wrapper. Carries its own MotionProvider (reduced-motion
 * + default transition) so the root layout does not pull framer-motion
 * into every page — only pages using Reveal (about/brand/aeryn) load it.
 */
export function Reveal({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <MotionProvider>
      <motion.div className={className} variants={fadeUp} initial="hidden" whileInView="show" viewport={{ once: true, margin: "-70px" }}>
        {children}
      </motion.div>
    </MotionProvider>
  );
}
