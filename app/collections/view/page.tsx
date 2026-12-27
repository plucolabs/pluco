"use client";

/**
 * Legacy collection route (/collections/view?address=0x…), kept for existing
 * links. The canonical route is /collections/<address>/; both render the
 * same live collection page.
 */

import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { CollectionDetail } from "@/components/market/collection-detail";

function View() {
  const params = useSearchParams();
  return <CollectionDetail address={(params.get("address") || "").trim()} />;
}

export default function CollectionViewPage() {
  return (
    <Suspense fallback={<main className="wrap py-16"><p className="flex items-center gap-2 text-sm text-faint" role="status"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading…</p></main>}>
      <View />
    </Suspense>
  );
}
