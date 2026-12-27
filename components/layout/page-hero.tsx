import { Sparkles, type LucideIcon } from "lucide-react";

export function PageHero({
  eyebrow,
  title,
  body,
  icon: Icon = Sparkles,
}: {
  eyebrow: string;
  title: string;
  body: string;
  icon?: LucideIcon;
}) {
  return (
    <section className="relative overflow-hidden border-b border-line text-center">
          <div className="hero-aurora pointer-events-none absolute inset-0" aria-hidden="true" />
          <div className="grid-noise grid-drift pointer-events-none absolute inset-0 opacity-30" aria-hidden="true" />
      <div className="wrap relative z-10 flex flex-col items-center py-12 sm:py-16">
        <p className="eyebrow inline-flex items-center gap-1.5"><Icon size={14} aria-hidden="true" />{eyebrow}</p>
        <h1 className="mt-4 max-w-[900px] text-balance text-[34px] leading-[1.05] sm:text-[48px]">{title}</h1>
        <p className="mt-4 max-w-[620px] text-[14px] leading-7 text-body">{body}</p>
      </div>
    </section>
  );
}
