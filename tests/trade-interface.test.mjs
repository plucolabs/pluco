import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  amountExceedsBalance,
  amountToRaw,
  formatExecutionDuration,
  percentOfBalance,
  sanitizeAmountInput,
  tokenUsdPrice,
  usdForAmount,
} from "../lib/market/trade-interface.ts";

const src = readFileSync(new URL("../components/market/multi-chain-token-market.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/trade/page.tsx", import.meta.url), "utf8");

test("amount input is sanitized to one decimal capped at token precision", () => {
  assert.equal(sanitizeAmountInput("1a2.3.4", 6), "12.34");
  assert.equal(sanitizeAmountInput(".5", 6), "0.5");
  assert.equal(sanitizeAmountInput("0007", 6), "7");
  assert.equal(sanitizeAmountInput("1.123456789", 6), "1.123456");
  assert.equal(sanitizeAmountInput("-5e3", 8), "53");
});

test("raw parsing and insufficient-balance detection are exact", () => {
  assert.equal(amountToRaw("1.5", 6), 1_500_000n);
  assert.equal(amountToRaw("0", 6), null);
  assert.equal(amountExceedsBalance("2", 6, 1_500_000n), true);
  assert.equal(amountExceedsBalance("1.5", 6, 1_500_000n), false);
  assert.equal(amountExceedsBalance("99", 6, null), false);
});

test("percent-of-balance uses exact bigint math", () => {
  assert.equal(percentOfBalance(1_500_000n, 50, 6), "0.75");
  assert.equal(percentOfBalance(1_500_000n, 100, 6), "1.5");
  assert.equal(percentOfBalance(3n, 25, 8), "0");
});

test("USD price picks first usable candidate; ETA formats honestly", () => {
  assert.equal(tokenUsdPrice([undefined, "0", "2500.5"]), 2500.5);
  assert.equal(tokenUsdPrice([null, -1]), null);
  assert.equal(usdForAmount(2, 2500), 5000);
  assert.equal(usdForAmount(0, 2500), null);
  assert.equal(formatExecutionDuration(45), "~45 sec");
  assert.equal(formatExecutionDuration(300), "~5 min");
  assert.equal(formatExecutionDuration(3900), "~1h 5m");
  assert.equal(formatExecutionDuration(undefined), null);
});

test("trade interface: auto-quote, countdown, Max/%, insufficient state", () => {
  assert.match(src, /lastAutoQuote/);
  assert.match(src, /void getQuote\(true\)/);
  assert.match(src, /Quote expires in/);
  assert.match(src, /\[25, 50, 75, 100\]/);
  assert.match(src, /Insufficient " \+ from\.symbol \+ " balance/);
  assert.match(src, /sanitizeAmountInput\(event\.target\.value, from\.decimals\)/);
});

test("trade interface: USD both sides, flip carries output, route time/steps", () => {
  assert.match(src, /payUsd === null/);
  assert.match(src, /receiveUsd === null/);
  assert.match(src, /const carried = quote \? formatUnits\(BigInt\(quote\.estimate\.toAmount\)/);
  assert.match(src, /Estimated time/);
  assert.match(src, /Route steps/);
  assert.match(src, /Min received/);
});

test("picker: popular chips, balances, honest count, wider cap", () => {
  assert.match(src, /Popular tokens/);
  assert.match(src, /pickerBalances\[/);
  assert.match(src, /Showing \{filtered\.length\} of \{pickerTokens\.length\}/);
  assert.match(src, /slice\(0, 100\)/);
});

test("trade page is swap-first: compact hero, intro hidden on mobile", () => {
  assert.match(page, /py-6 text-center sm:py-10/);
  assert.match(page, /hidden max-w-\[560px\][^"]*sm:block/);
  assert.match(page, /wrap py-5 sm:py-10/);
});

test("0.5% fee wiring untouched", () => {
  assert.match(src, /applyLifiFeeParams\(params, lifiFeeEnabled === true\)/);
  assert.match(src, /feeDisclosureRows\(quote\.estimate\.feeCosts, lifiFeeEnabled === true\)/);
});
