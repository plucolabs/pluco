import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTIVITY_WINDOW_LABEL,
  PROTOCOL_EARNINGS_NOTE,
  protocolEarnings,
} from "../lib/market/collection-stats.ts";
import { serializeJsonLd, socialImage } from "../lib/seo.ts";

function event(overrides = {}) {
  return {
    id: "0xabc:1",
    kind: "sale",
    itemId: "0xaaaa:1",
    collectionName: "Alpha",
    tokenId: 1,
    priceEth: 1,
    feeEth: 0.125,
    royaltyEth: 0.25,
    from: "0x1",
    to: "0x2",
    at: 1000,
    source: "chain",
    ...overrides,
  };
}

test("protocol earnings sum only sale events, from their recorded fee/royalty amounts", () => {
  const earnings = protocolEarnings([
    event(),
    event({ id: "0xabc:2", priceEth: 2, feeEth: 0.0625, royaltyEth: 0 }),
    // Non-sale kinds never contribute, even if amounts are present.
    event({ id: "0xabc:3", kind: "list", priceEth: 9, feeEth: 9, royaltyEth: 9 }),
    event({ id: "0xabc:4", kind: "offer", priceEth: 9, feeEth: 9, royaltyEth: 9 }),
    event({ id: "0xabc:5", kind: "cancel", priceEth: 9, feeEth: 9, royaltyEth: 9 }),
  ]);
  assert.deepEqual(earnings, { sales: 2, volumeEth: 3, feesEth: 0.1875, royaltiesEth: 0.25 });
});

test("missing or non-finite amounts contribute nothing and are never estimated", () => {
  const earnings = protocolEarnings([
    // A sale whose event amounts were not read (legacy shape: fields absent).
    event({ feeEth: undefined, royaltyEth: undefined }),
    event({ id: "0xabc:2", priceEth: null, feeEth: null, royaltyEth: null }),
    event({ id: "0xabc:3", priceEth: Number.NaN, feeEth: Number.POSITIVE_INFINITY, royaltyEth: Number.NaN }),
  ]);
  // Sales still count; only the one finite price sums, fees/royalties stay 0
  // because no finite amount was read — not because a rate was applied.
  assert.deepEqual(earnings, { sales: 3, volumeEth: 1, feesEth: 0, royaltiesEth: 0 });
});

test("an empty window is a real zero, and the note labels the window honestly", () => {
  assert.deepEqual(protocolEarnings([]), {
    sales: 0,
    volumeEth: 0,
    feesEth: 0,
    royaltiesEth: 0,
  });
  assert.ok(PROTOCOL_EARNINGS_NOTE.includes(ACTIVITY_WINDOW_LABEL));
  assert.match(PROTOCOL_EARNINGS_NOTE, /not lifetime totals/i);
});

test("JSON-LD serialization cannot break out of the script tag", () => {
  const serialized = serializeJsonLd({ name: '</script><script>alert("x")</script> & \u2028' });
  assert.ok(!serialized.includes("</script>"));
  assert.ok(!serialized.includes("<"));
  assert.equal(JSON.parse(serialized).name, '</script><script>alert("x")</script> & \u2028');
});

test("social image uses real https artwork and falls back to the shared card otherwise", () => {
  assert.deepEqual(socialImage("https://example.com/art.png", "Art"), {
    url: "https://example.com/art.png",
    alt: "Art",
  });
  for (const bad of [null, undefined, "", "http://example.com/art.png", "data:image/png;base64,xx", "ipfs://bafy"]) {
    const image = socialImage(bad, "Art");
    assert.equal(image.width, 1200);
    assert.equal(image.height, 630);
  }
});
