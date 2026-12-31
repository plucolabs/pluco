import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { CreatorStudio } from "@/components/creator/creator-studio";

export const metadata: Metadata = pageMetadata({
  title: "Creator Studio",
  description: "Manage your PLUCO collections, primary sales and marketplace proceeds.",
  path: "/studio/",
  noindex: true,
});

export default function StudioPage() {
  return (
    <main className="wrap min-h-[70vh]">
      <div className="py-10 sm:py-14"><CreatorStudio /></div>
    </main>
  );
}
