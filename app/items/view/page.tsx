import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import { ItemDetail } from "@/components/market/item-detail";

export const metadata: Metadata = pageMetadata({
  title: "Item",
  description: "Artwork listed and traded on the PLUCO marketplace.",
  path: "/items/view/",
  noindex: true,
});

export default function ItemPage() {
  return (
    <main>
      <section className="px-5 py-8 sm:px-6">
        <div className="mx-auto max-w-[1180px]">
          <Suspense fallback={<p className="flex items-center gap-2 text-[13px] text-faint" role="status"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading item…</p>}>
            <ItemDetail />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
