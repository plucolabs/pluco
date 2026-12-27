import Link from "next/link";
import {
  Activity,
  BookOpen,
  Compass,
  LayoutGrid,
  Plus,
  Trophy,
} from "lucide-react";
import { Circuitry } from "@/components/ui/circuitry";

const LINKS = [
  { label: "Explore", href: "/explore", icon: Compass },
  { label: "Collections", href: "/collections", icon: LayoutGrid },
  { label: "Rankings", href: "/rankings", icon: Trophy },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Create", href: "/studio", icon: Plus },
  { label: "Docs", href: "/docs", icon: BookOpen },
] as const;

export function Footer() {
  return (
    <footer className="relative mt-auto overflow-hidden border-t border-line">
      <Circuitry variant="footer" />
      <div className="wrap relative z-10 flex flex-col items-center justify-center gap-3 py-5 text-center text-[11px] text-faint">
        <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          {LINKS.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="focus-ring inline-flex items-center gap-1.5 text-[12px] text-mute transition hover:text-paper"
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-col items-center justify-center gap-1 sm:flex-row sm:gap-3">
          <span>© 2026 VECTOLITH</span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span>Built for art and the people who collect it.</span>
        </div>
      </div>
    </footer>
  );
}
