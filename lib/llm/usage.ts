/**
 * Wires LLM token usage into the cost-cap guardrail. Without this call,
 * costCap.ts always passes because spend is never recorded.
 */
import { recordTokenSpend } from "@/lib/guardrails/costCap";

interface UsageBearing {
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  } | null;
}

export function recordUsage(eventId: string | undefined, response: UsageBearing, model: string): void {
  if (!eventId) return;
  const inputTokens = response.usage?.prompt_tokens ?? 0;
  const outputTokens = response.usage?.completion_tokens ?? 0;
  if (inputTokens === 0 && outputTokens === 0) return;
  recordTokenSpend(eventId, inputTokens, outputTokens, model);
}
