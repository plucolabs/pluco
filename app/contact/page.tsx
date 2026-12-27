import type { Metadata } from "next";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, BookOpen, Users } from "lucide-react";

export const metadata: Metadata = { title: "Contact" };

const channels = [
  { label: "Documentation", detail: "PLUCO help and guides", href: "/docs", icon: BookOpen },
  { label: "Community", detail: "Community status and updates", href: "/community", icon: Users },
];

export default function ContactPage() {
  return (
    <main>
      <PageHero
        eyebrow="Contact"
        title="Start a conversation."
        body="For creator onboarding, partnerships, press and take-down requests. Find product guidance and community updates through PLUCO's public help channels."
      />
      <section className="wrap grid gap-16 py-16 lg:grid-cols-[0.6fr_1.4fr]">
        <div>
          <p className="eyebrow">Channels</p>
          <p className="mt-4 max-w-[280px] text-[13px] leading-6 text-mute">
            Browse the documentation for product guidance or visit the community page for updates and discussion.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button href="/protocol" variant="secondary">
              Protocol
            </Button>
            <Button href="/about" variant="ghost">
              About PLUCO
            </Button>
          </div>
        </div>
        <div className="border-t border-line">
          {channels.map(({ label, detail, href, icon: Icon }) => (
            <a
              key={label}
              href={href}
              className="group grid grid-cols-[140px_1fr_auto] items-center gap-4 border-b border-line py-6"
            >
              <span className="flex items-center gap-2 text-[13px] text-mute">
                <Icon size={14} aria-hidden="true" /> {label}
              </span>
              <span className="text-[13px] text-paper group-hover:underline group-hover:decoration-white/30 group-hover:underline-offset-4">
                {detail}
              </span>
              <ArrowUpRight size={14} className="text-faint" aria-hidden="true" />
            </a>
          ))}
        </div>
      </section>
    </main>
  );
}
