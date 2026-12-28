import assert from "node:assert/strict";
import { test } from "node:test";
import { saleSplit, saleSplitTotals } from "../lib/earnings.ts";

test("sale split deducts fee and royalty from price", () => {
  const split = saleSplit(1, 7.5, 2.5);
  assert.equal(split.feeEth, 0.025);
  assert.equal(split.royaltyEth, 0.075);
  assert.equal(split.sellerEth, 0.9);
});

test("sale split rejects invalid inputs instead of inventing numbers", () => {
  assert.equal(saleSplit(0, 7.5, 2.5), null);
  assert.equal(saleSplit(-1, 7.5, 2.5), null);
  assert.equal(saleSplit(1, 21, 2.5), null);
  assert.equal(saleSplit(1, 7.5, 6), null);
  assert.equal(saleSplit(Number.NaN, 7.5, 2.5), null);
});

test("totals scale per-sale split and validate sales count", () => {
  const totals = saleSplitTotals(0.1, 10, 2.5, 50);
  assert.equal(totals.priceEth, 5);
  assert.equal(totals.royaltyEth, 0.5);
  assert.equal(saleSplitTotals(0.1, 10, 2.5, 0), null);
  assert.equal(saleSplitTotals(0.1, 10, 2.5, 1.5), null);
});
