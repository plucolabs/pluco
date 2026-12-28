/**
 * Shared icon vocabulary for the marketplace surfaces.
 *
 * One mapping per concept, so a sale, a floor price or a category looks the
 * same everywhere it appears: activity kinds, stat labels and category chips
 * all resolve through here instead of each view picking its own glyph.
 * Decorative icons are aria-hidden; the registered badge is the one icon that
 * carries meaning on its own, so it exposes a label. It means only that the
 * collection is registry-active onchain — never that artwork, identity or
 * provenance was verified — and callers render it only when the data they
 * hold actually says so; where registry status is unknown, no badge.
 */

import {
  ArrowRightLeft,
  BadgeCheck,
  Ban,
  Boxes,
  Camera,
  ChartColumn,
  Clapperboard,
  CircleUserRound,
  Flame,
  Gamepad2,
  Gem,
  HandCoins,
  Inbox,
  Layers,
  LayoutGrid,
  ListChecks,
  Music,
  Palette,
  PencilLine,
  Percent,
  ReceiptText,
  Shapes,
  ShoppingBag,
  Sparkles,
  Tag,
  TrendingUp,
  Users,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Circuitry } from "@/components/ui/circuitry";

export type { LucideIcon };

/** Category name (as stored on collections/items) to its chip/card icon. */
export function categoryIcon(category: string): LucideIcon {
  const key = category.trim().toLowerCase();
  if (key === "all") return LayoutGrid;
  if (key.includes("photo")) return Camera;
  if (key.includes("music") || key.includes("audio")) return Music;
  if (key.includes("gam")) return Gamepad2;
  if (key.includes("pfp") || key.includes("avatar") || key.includes("profile")) return CircleUserRound;
  if (key.includes("generative")) return WandSparkles;
  if (key === "3d" || key.includes("3d")) return Boxes;
  if (key.includes("anim") || key.includes("video") || key.includes("film")) return Clapperboard;
  if (key.includes("collect")) return Gem;
  if (key.includes("art") || key.includes("illustrat") || key.includes("paint")) return Palette;
  return Shapes;
}

/** Decorative category glyph for a category name. */
export function CategoryIcon({
  category,
  size = 14,
  className,
}: {
  category: string;
  size?: 14 | 16 | 18;
  className?: string;
}) {
  const props = { size, "aria-hidden": true as const, className };
  switch (categoryIcon(category)) {
    case Camera: return <Camera {...props} />;
    case Music: return <Music {...props} />;
    case Gamepad2: return <Gamepad2 {...props} />;
    case CircleUserRound: return <CircleUserRound {...props} />;
    case WandSparkles: return <WandSparkles {...props} />;
    case Boxes: return <Boxes {...props} />;
    case Clapperboard: return <Clapperboard {...props} />;
    case Gem: return <Gem {...props} />;
    case Palette: return <Palette {...props} />;
    case LayoutGrid: return <LayoutGrid {...props} />;
    default: return <Shapes {...props} />;
  }
}

/** Marketplace activity kinds, plus ownership transfer/burn. */
export const ACTIVITY_KIND_ICONS: Record<
  "list" | "update" | "sale" | "mint" | "cancel" | "offer" | "transfer" | "burn",
  LucideIcon
> = {
  list: Tag,
  update: PencilLine,
  sale: ShoppingBag,
  mint: Sparkles,
  cancel: Ban,
  offer: HandCoins,
  transfer: ArrowRightLeft,
  burn: Flame,
};

/** Stat labels used across collection cards, tables and detail pages. */
export const STAT_ICONS = {
  floor: Tag,
  volume: ChartColumn,
  sales: ReceiptText,
  owners: Users,
  listed: ListChecks,
  items: LayoutGrid,
  collections: Layers,
  bestOffer: HandCoins,
  change: TrendingUp,
  royalty: Percent,
  mint: Sparkles,
} as const;

/**
 * Registered-collection mark. Rendered as an image with a label because the
 * badge itself is the information; the glyph inside stays decorative. The
 * label is always a registry claim ("Registered collection"), never a
 * verification claim.
 */
export function VerifiedBadge({
  label = "Registered collection",
  size = 14,
  className,
}: {
  label?: string;
  size?: 14 | 16 | 18;
  className?: string;
}) {
  return (
    <span role="img" aria-label={label} title={label} className={cn("inline-flex shrink-0", className)}>
      <BadgeCheck size={size} aria-hidden="true" />
    </span>
  );
}

/** Preferred name; VerifiedBadge is kept for existing imports. */
export const RegisteredBadge = VerifiedBadge;

/** Empty state: icon, optional heading, explanation and any actions. */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  children,
  className,
}: {
  icon?: LucideIcon;
  title?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("relative overflow-hidden text-center", className)}>
      <Circuitry variant="soft" />
      <div className={cn("relative z-10 flex flex-col", className?.includes("text-left") ? "items-start" : "items-center")}>
        <span className="grid h-11 w-11 place-items-center rounded-full border border-line bg-surface text-mute">
          <Icon size={18} aria-hidden="true" />
        </span>
        {title ? <h2 className="mt-4 text-[18px]">{title}</h2> : null}
        {children}
      </div>
    </div>
  );
}
