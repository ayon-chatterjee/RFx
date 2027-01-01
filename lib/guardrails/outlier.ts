import type { Guardrail, GuardrailContext, GuardrailResult } from "./registry";

export interface PriceCheck {
  lineNo: number;
  vendorId: string;
  price: number;
  peerMedian: number;
  ratio: number;
}

// Flag prices that are more than 3× or less than 1/3× the peer median
const OUTLIER_HIGH = 3.0;
const OUTLIER_LOW = 1 / 3;

export const outlierGuardrail: Guardrail = {
  id: "outlier-price",
  stage: "normalize",

  async check(ctx: GuardrailContext): Promise<GuardrailResult> {
    const checks = ctx.metadata?.outlierChecks as PriceCheck[] | undefined;
    if (!checks || checks.length === 0) return { kind: "pass", guardrailId: this.id };

    const flagged = checks.filter(c => c.ratio > OUTLIER_HIGH || c.ratio < OUTLIER_LOW);
    if (flagged.length === 0) return { kind: "pass", guardrailId: this.id };

    return {
      kind: "flag",
      guardrailId: this.id,
      reason: `${flagged.length} price(s) are statistical outliers vs peer median`,
      details: { flagged },
    };
  },
};
