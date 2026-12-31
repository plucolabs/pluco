import { asset } from "@/lib/asset";

/** The ETH mark used next to prices and balances, from the self-hosted asset.
 * Decorative: the amount beside it is always labelled ETH in text (or with
 * an sr-only "ETH" where the mark alone carried the unit), so the image
 * itself stays out of the accessibility tree instead of repeating it. */
export function EthIcon({ size = 12, className = "" }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={asset("/tokens/eth.webp")} alt="" aria-hidden="true" width={size} height={size} loading="lazy" decoding="async" className={className} />
  );
}
