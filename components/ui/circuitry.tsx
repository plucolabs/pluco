import { asset } from "@/lib/asset";

/**
 * Alien glyph circuitry: the approved PLUCO identity layer. Straight traces
 * only, spread across the surface with blended opacity — faint behind text,
 * stronger toward the edges. Purely decorative; content sits above it.
 * The image path goes through asset() so the deploy base path is honoured.
 */
export function Circuitry({
  variant = "hero",
  className = "",
}: {
  variant?: "hero" | "soft" | "footer" | "gate";
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`circuitry circuitry-${variant} pointer-events-none absolute inset-0 ${className}`}
      style={{ backgroundImage: `url("${asset("/brand/alien-glyph-circuitry-v2.webp")}")` }}
    />
  );
}
