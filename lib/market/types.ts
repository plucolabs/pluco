/**
 * Marketplace data model. Published inventory and activity are sourced from
 * Base contracts and their emitted events; unavailable chain data stays null.
 *
 * The types live in @plucolabs/pluco-types; they are re-exported here so
 * existing `./types` imports keep working.
 */
import type { FilterState } from "@plucolabs/pluco-types";

export type {
  Trait,
  ItemSource,
  CollectionSummary,
  SortKey,
  StatusFilter,
  FilterState,
} from "@plucolabs/pluco-types";

import type { ActivityEvent as BaseActivityEvent, MarketItem as BaseMarketItem, Offer as BaseOffer } from "@plucolabs/pluco-types";

/**
 * Market item plus its listing payment token. priceEth/priceWei are set
 * only for ETH listings; a USDC listing carries priceAmount (raw
 * micro-USDC) + paymentToken instead — never an ETH-denominated fake.
 */
export type MarketItem = BaseMarketItem & {
  paymentToken?: string | null;
  priceAmount?: string | null;
  paymentSymbol?: "ETH" | "USDC" | null;
};

export type Offer = Omit<BaseOffer, "priceEth"> & {
  /** ETH offers only; USDC offers carry amount/paymentToken. */
  priceEth: number | null;
  paymentToken?: string | null;
  amount?: string | null;
  paymentSymbol?: "ETH" | "USDC" | null;
};

import type { CollectionSummary } from "@plucolabs/pluco-types";

/**
 * A collection summary plus its cover art when the catalog actually read
 * one (a listed item's image). Null means no cover was read — cards show
 * the initial tile rather than inventing artwork.
 */
export type CollectionSummaryWithCover = CollectionSummary & {
  coverImage: string | null;
};

export const EMPTY_FILTERS: FilterState = {
  query: "",
  status: "all",
  categories: [],
  collections: [],
  traits: {},
  minPrice: null,
  maxPrice: null,
  sort: "recent",
};

/** Activity event plus payment token; priceEth/feeEth/royaltyEth are ETH-only. */
export type ActivityEvent = BaseActivityEvent & {
  paymentToken?: string | null;
  priceAmount?: string | null;
  paymentSymbol?: "ETH" | "USDC" | null;
};
