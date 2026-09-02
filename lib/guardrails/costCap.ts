import type { Guardrail, GuardrailContext, GuardrailResult } from "./registry";

const CAP_USD = parseFloat(process.env.COST_CAP_PER_EVENT_USD ?? "5");

// Tracks spend per event in memory (replaced by DB in production)
const spendByEvent = new Map<string, number>();

export function recordTokenSpend(eventId: string, inputTokens: number, outputTokens: number, model: string): void {
  const inputCost = model.includes("haiku") ? inputTokens * 0.00000025 : inputTokens * 0.000003;
  const outputCost = model.includes("haiku") ? outputTokens * 0.00000125 : outputTokens * 0.000015;
  const total = inputCost + outputCost;
  spendByEvent.set(eventId, (spendByEvent.get(eventId) ?? 0) + total);
}

export function getEventSpend(eventId: string): number {
  return spendByEvent.get(eventId) ?? 0;
}

export const costCapGuardrail: Guardrail = {
  id: "cost-cap",
  stage: "extract",

  async check(ctx: GuardrailContext): Promise<GuardrailResult> {
    if (!ctx.eventId) return { kind: "pass", guardrailId: this.id };
    const spent = getEventSpend(ctx.eventId);

    if (spent >= CAP_USD) {
      return {
        kind: "block",
        guardrailId: this.id,
        reason: `Event token spend ($${spent.toFixed(3)}) exceeds cap ($${CAP_USD})`,
        details: { spentUsd: spent, capUsd: CAP_USD },
      };
    }

    if (spent >= CAP_USD * 0.8) {
      return {
        kind: "flag",
        guardrailId: this.id,
        reason: `Event token spend ($${spent.toFixed(3)}) approaching cap ($${CAP_USD})`,
        details: { spentUsd: spent, capUsd: CAP_USD },
      };
    }

    return { kind: "pass", guardrailId: this.id };
  },
};
