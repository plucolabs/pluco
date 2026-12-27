import type { Metadata } from "next";
import { Suspense } from "react";
import { ItemDetail } from "@/components/market/item-detail";

export const metadata: Metadata = { title: "Item" };

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <section className="px-5 py-8 sm:px-6">
        <div className="mx-auto max-w-[1180px]">
          <Suspense fallback={<p className="text-[13px] text-faint">Loading item…</p>}>
            <ItemDetail id={decodeURIComponent(id)} />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
