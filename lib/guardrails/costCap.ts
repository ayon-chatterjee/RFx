import type { Guardrail, GuardrailContext, GuardrailResult } from "./registry";

const CAP_USD = parseFloat(process.env.COST_CAP_PER_EVENT_USD ?? "5");

// Tracks spend per event in memory (replaced by DB in production)
const spendByEvent = new Map<string, number>();

// Per-token USD prices. Groq's published rates (approx, per-token not per-1M):
//   llama-3.1-8b-instant:            $0.00000005 in / $0.00000008 out
//   llama-3.3-70b-versatile:         $0.00000059 in / $0.00000079 out
//   llama-4-scout (vision):          $0.00000011 in / $0.00000034 out
//   Anthropic (fallback if LLM_BASE_URL points at Claude):
//   claude-haiku:                    $0.00000025 in / $0.00000125 out
//   claude-sonnet (other/default):   $0.000003   in / $0.000015   out
function tokenPrices(model: string): { input: number; output: number } {
  const m = model.toLowerCase();
  if (m.includes("8b") || m.includes("instant")) return { input: 0.00000005, output: 0.00000008 };
  if (m.includes("scout") || m.includes("vision") || m.includes("llama-4")) return { input: 0.00000011, output: 0.00000034 };
  if (m.includes("70b") || m.includes("versatile")) return { input: 0.00000059, output: 0.00000079 };
  if (m.includes("haiku")) return { input: 0.00000025, output: 0.00000125 };
  return { input: 0.000003, output: 0.000015 }; // sonnet / unknown default
}

export function recordTokenSpend(eventId: string, inputTokens: number, outputTokens: number, model: string): void {
  const { input, output } = tokenPrices(model);
  const total = inputTokens * input + outputTokens * output;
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
