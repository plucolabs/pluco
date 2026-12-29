/**
 * Pure listing-id window planning for the catalog scan. Marketplace
 * listing ids are 0-based: activeListing() returns listingId + 1 (0 means
 * none), so the highest valid id is listingCount - 1. Pure, unit-testable.
 */

/** Next window of listing ids, newest first: end, end-1, …, first. */
export function listingScanWindow(endId: number, windowSize: number): { ids: number[]; nextEnd: number } | null {
  const size = Math.max(1, Math.floor(windowSize));
  const end = Math.floor(endId);
  if (!Number.isFinite(end) || end < 0) return null;
  const first = Math.max(0, end - size + 1);
  const ids: number[] = [];
  for (let id = end; id >= first; id -= 1) ids.push(id);
  return { ids, nextEnd: first - 1 };
}
