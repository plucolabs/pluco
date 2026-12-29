import assert from "node:assert/strict";
import { test } from "node:test";
import { listingScanWindow } from "../lib/market/listing-scan.ts";

test("listing scan starts at listingCount - 1 (0-based ids) and walks down to 0", () => {
  // One listing: count - 1 = 0, so id 0 is scanned (not skipped).
  assert.deepEqual(listingScanWindow(0, 200), { ids: [0], nextEnd: -1 });
  // Two listings, newest first: ids 1 then 0.
  assert.deepEqual(listingScanWindow(1, 200), { ids: [1, 0], nextEnd: -1 });
  // More listings than one window: first window ends at 0, nextEnd -1 stops the scan.
  const window = listingScanWindow(4, 2);
  assert.deepEqual(window, { ids: [4, 3], nextEnd: 2 });
  assert.deepEqual(listingScanWindow(window.nextEnd, 2), { ids: [2, 1], nextEnd: 0 });
  assert.deepEqual(listingScanWindow(0, 2), { ids: [0], nextEnd: -1 });
  // Exhausted scan returns null.
  assert.equal(listingScanWindow(-1, 200), null);
});
