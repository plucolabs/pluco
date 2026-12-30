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
  MarketItem,
  CollectionSummary,
  ActivityEvent,
  Offer,
  SortKey,
  StatusFilter,
  FilterState,
} from "@plucolabs/pluco-types";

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
