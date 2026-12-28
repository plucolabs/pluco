import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, BookOpen, Users } from "lucide-react";
import { GitHubIcon } from "@/components/ui/brand-icons";

export const metadata: Metadata = pageMetadata({
  title: "Contact",
  description:
    "Reach PLUCO through GitHub issues, read the docs, or check community status. No support email — these are the channels that are actually read.",
  path: "/contact/",
});

const channels = [
  {
    label: "GitHub issues",
    detail: "Bugs, questions and take-down requests — the channel that is actually read",
    href: "https://github.com/vectolith/pluco/issues",
    icon: GitHubIcon,
    external: true,
  },
  { label: "Documentation", detail: "PLUCO help and guides", href: "/docs/", icon: BookOpen, external: false },
  { label: "Community", detail: "Community status and updates", href: "/community/", icon: Users, external: false },
];

export default function ContactPage() {
  return (
    <main>
      <PageHero
        eyebrow="Contact"
        title="Start a conversation."
        body="PLUCO is a small open-source project, not a support desk. There is no contact email and no ticket queue — GitHub issues are where questions, bugs and take-down requests actually get read."
      />
      <section className="wrap grid gap-10 py-12 sm:py-16 lg:grid-cols-[0.6fr_1.4fr] lg:gap-16">
        <div>
          <p className="eyebrow">Channels</p>
          <p className="mt-4 max-w-[280px] text-[13px] leading-6 text-mute">
            Check the documentation first — most how-to questions are answered there. For
            anything else, open a GitHub issue with what you expected and what happened.
            Never post a seed phrase or private key anywhere; nobody from PLUCO will ever
            ask for one.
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
          {channels.map(({ label, detail, href, icon: Icon, external }) => (
            <a
              key={label}
              href={href}
              {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
              className="group grid min-h-11 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-b border-line py-5 sm:grid-cols-[140px_1fr_auto] sm:py-6"
            >
              <span className="flex items-center gap-2 text-[13px] text-mute">
                <Icon size={14} aria-hidden="true" /> {label}
              </span>
              <span className="col-span-2 text-[13px] leading-6 text-paper group-hover:underline sm:col-span-1 group-hover:decoration-white/30 group-hover:underline-offset-4">
                {detail}
              </span>
              <ArrowUpRight size={14} className="col-start-2 row-start-1 text-faint sm:col-start-auto sm:row-start-auto" aria-hidden="true" />
            </a>
          ))}
        </div>
      </section>
    </main>
  );
}
