/**
 * LI.FI integrator fee (Ganiyu, 2026-12-30: pluco charges 0.5% on swaps).
 *
 * LI.FI monetization: pass `integrator` + `fee` (decimal fraction of the
 * sending amount, 0.005 = 0.5%) on quote requests; LI.FI adds its own
 * ~0.25% service fee on top and forwards the integrator share to the fee
 * wallet configured in the LI.FI Partner Portal (portal.li.fi) for the
 * "pluco" integration.
 *
 * Activation gate: until the portal integration exists AND its fee wallet
 * is configured/active, quotes carrying `fee` fail (LI.FI error 1011,
 * "not configured for collecting fees on chain"). So the fee is sent only
 * when public/config.json sets `"lifiIntegratorFeeEnabled": true`
 * (one-line flip after portal activation, no code change). While disabled
 * we still send `integrator=pluco` alone — analytics/tracking only, no
 * fee charged, quotes unaffected. Disclosure copy always matches the
 * gate state, never claiming a fee that is not being charged.
 */

export const LIFI_INTEGRATOR = "pluco";
/** Decimal fraction sent to LI.FI: 0.005 = 0.5%. */
export const LIFI_INTEGRATOR_FEE = 0.005;
export const LIFI_INTEGRATOR_FEE_PERCENT = "0.5%";
/** LI.FI's own service fee, charged by LI.FI on top of ours. */
export const LIFI_SERVICE_FEE_PERCENT = "~0.25%";

/** Apply integrator (+ fee when enabled) to quote params, in place. */
export function applyLifiFeeParams(params: URLSearchParams, feeEnabled: boolean): URLSearchParams {
  params.set("integrator", LIFI_INTEGRATOR);
  if (feeEnabled) params.set("fee", String(LIFI_INTEGRATOR_FEE));
  else params.delete("fee");
  return params;
}

export type LifiFeeCost = {
  name?: string;
  amount?: string;
  amountUSD?: string;
  token?: { symbol?: string; decimals?: number };
  feeSplit?: { integratorFee?: string; lifiFee?: string };
};

export type FeeDisclosureRow = { label: string; amountUSD?: string; amount?: string; symbol?: string; decimals?: number };

/**
 * Honest fee rows for the quote panel, from the quote's own feeCosts.
 * LI.FI names integrator entries after the integrator (or exposes
 * feeSplit.integratorFee); those render as the PLUCO fee. Everything else
 * keeps LI.FI's name. When the gate is off, no PLUCO row is invented —
 * the panel shows "PLUCO fee 0%" separately via plucoFeeLabel(false).
 */
export function feeDisclosureRows(feeCosts: LifiFeeCost[] | undefined, feeEnabled: boolean): FeeDisclosureRow[] {
  if (!Array.isArray(feeCosts)) return [];
  return feeCosts
    .filter((fee) => fee && typeof fee === "object")
    .map((fee) => {
      const name = typeof fee.name === "string" ? fee.name.trim() : "";
      const isIntegrator =
        feeEnabled &&
        (name.toLowerCase() === LIFI_INTEGRATOR ||
          name.toLowerCase().includes("integrator") ||
          (fee.feeSplit !== undefined && fee.feeSplit.integratorFee !== undefined && name.toLowerCase().includes(LIFI_INTEGRATOR)));
      return {
        label: isIntegrator ? "PLUCO fee (" + LIFI_INTEGRATOR_FEE_PERCENT + ")" : name || "Route fee",
        amountUSD: fee.amountUSD,
        amount: fee.amount,
        symbol: fee.token?.symbol,
        decimals: fee.token?.decimals,
      };
    });
}

/** True when feeCosts already carries a PLUCO/integrator row. */
export function hasPlucoFeeRow(feeCosts: LifiFeeCost[] | undefined, feeEnabled: boolean): boolean {
  return feeDisclosureRows(feeCosts, feeEnabled).some((row) => row.label.startsWith("PLUCO fee"));
}

export function plucoFeeLabel(feeEnabled: boolean): string {
  return feeEnabled ? LIFI_INTEGRATOR_FEE_PERCENT : "0%";
}

/** One-line disclosure under the quote / before quoting. Matches gate. */
export function swapFeeDisclosure(feeEnabled: boolean): string {
  return feeEnabled
    ? "PLUCO fee is " + LIFI_INTEGRATOR_FEE_PERCENT + " of the amount you send. The LI.FI routing fee is typically " +
        LIFI_SERVICE_FEE_PERCENT + ", charged by LI.FI on top. Both are already included in this quote."
    : "PLUCO fee is 0%. The LI.FI routing fee is typically " + LIFI_SERVICE_FEE_PERCENT +
        ", charged by LI.FI and already included in this quote.";
}
