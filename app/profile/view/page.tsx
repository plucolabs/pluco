import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import { ProfileView } from "@/components/market/profile-view";

export const metadata: Metadata = pageMetadata({
  title: "Profile",
  description: "A collector profile on PLUCO: artwork collected and listed on Base.",
  path: "/profile/view/",
  noindex: true,
});

export default function ProfilePage() {
  return (
    <main>
      <section className="px-5 py-8 sm:px-6">
        <div className="mx-auto max-w-[1180px]">
          <Suspense fallback={<p className="flex items-center gap-2 text-[13px] text-faint" role="status"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading profile…</p>}>
            <ProfileView />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
