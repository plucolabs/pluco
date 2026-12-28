import assert from "node:assert/strict";
import { test } from "node:test";
import { isTransientRpcError, mapBounded } from "../lib/market/format.ts";

test("transient RPC errors are classified for no-burst fallback", () => {
  assert.equal(isTransientRpcError(new Error("429 Too Many Requests")), true);
  assert.equal(isTransientRpcError({ code: "NETWORK_ERROR", message: "network" }), true);
  assert.equal(isTransientRpcError(new Error("execution reverted")), false);
  assert.equal(isTransientRpcError(null), false);
});

test("mapBounded preserves order and bounds concurrency", async () => {
  let active = 0; let peak = 0;
  const out = await mapBounded([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12]);
  assert.ok(peak <= 2);
});
