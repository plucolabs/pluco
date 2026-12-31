import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// LI.FI integrator fee 2026-12-30: Ganiyu chose 0.5%, gated behind
// public/config.json until the portal fee wallet is active.

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("quote params: integrator always, fee=0.005 only when gate on", async () => {
  const { applyLifiFeeParams, LIFI_INTEGRATOR, LIFI_INTEGRATOR_FEE } =
    await import("../lib/wallet/lifi-fee.ts");
  assert.equal(LIFI_INTEGRATOR, "pluco");
  assert.equal(LIFI_INTEGRATOR_FEE, 0.005);

  const off = applyLifiFeeParams(new URLSearchParams({ fromChain: "8453" }), false);
  assert.equal(off.get("integrator"), "pluco");
  assert.equal(off.get("fee"), null);

  const on = applyLifiFeeParams(new URLSearchParams({ fromChain: "8453", fee: "9" }), true);
  assert.equal(on.get("integrator"), "pluco");
  assert.equal(on.get("fee"), "0.005");

  // Turning the gate back off strips a stale fee param.
  const stripped = applyLifiFeeParams(on, false);
  assert.equal(stripped.get("fee"), null);
});

test("fee disclosure rows label integrator fee as PLUCO, keep LI.FI rows", async () => {
  const { feeDisclosureRows, hasPlucoFeeRow, plucoFeeLabel, swapFeeDisclosure } =
    await import("../lib/wallet/lifi-fee.ts");
  const costs = [
    { name: "LI.FI Fixed Fee", amountUSD: "0.04", amount: "25000000000000", token: { symbol: "ETH", decimals: 18 } },
    { name: "pluco", amountUSD: "0.08", amount: "50000000000000", token: { symbol: "ETH", decimals: 18 } },
  ];
  const rows = feeDisclosureRows(costs, true);
  assert.equal(rows[0].label, "LI.FI Fixed Fee");
  assert.equal(rows[1].label, "PLUCO fee (0.5%)");
  assert.equal(rows[1].amountUSD, "0.08");
  assert.equal(hasPlucoFeeRow(costs, true), true);

  // Gate off: no PLUCO row invented, label stays 0%.
  assert.equal(hasPlucoFeeRow(costs, false), false);
  assert.equal(feeDisclosureRows(costs, false)[1].label, "pluco");
  assert.equal(plucoFeeLabel(false), "0%");
  assert.equal(plucoFeeLabel(true), "0.5%");
  assert.match(swapFeeDisclosure(false), /PLUCO fee is 0%/);
  assert.match(swapFeeDisclosure(true), /PLUCO fee is 0\.5%/);
  assert.match(swapFeeDisclosure(true), /LI\.FI routing fee is typically ~0\.25%/);
  assert.deepEqual(feeDisclosureRows(undefined, true), []);
});

test("gate wiring: config.json flag on, component reads it, no stale 0% claims", () => {
  const config = JSON.parse(read("public/config.json"));
  assert.equal(config.lifiIntegratorFeeEnabled, true);
  const component = read("components/market/multi-chain-token-market.tsx");
  assert.match(component, /applyLifiFeeParams\(params, lifiFeeEnabled === true\)/);
  assert.match(component, /loadChainConfig\(\)/);
  assert.match(component, /swapFeeDisclosure\(lifiFeeEnabled === true\)/);
  assert.doesNotMatch(component, /PLUCO adds no swap fee;|PLUCO fee is 0%\. The LI\.FI/);
  for (const page of ["app/docs/page.tsx", "app/legal/page.tsx", "app/trade/page.tsx"]) {
    assert.doesNotMatch(read(page), /adds 0% swap fee/, page);
  }
  assert.match(read("lib/chain-config.ts"), /lifiIntegratorFeeEnabled/);
});
