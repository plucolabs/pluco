import type { Metadata } from "next";
import { CollectionDetail } from "@/components/market/collection-detail";

export const metadata: Metadata = { title: "Collection" };

export default async function CollectionPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  return <CollectionDetail address={decodeURIComponent(address)} />;
}
