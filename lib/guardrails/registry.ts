export type GuardrailStage = "ingest" | "extract" | "normalize" | "analyst" | "award";
export type GuardrailResultKind = "pass" | "flag" | "block";

export interface GuardrailContext {
  stage: GuardrailStage;
  eventId?: string;
  artifactId?: string;
  messageId?: string;
  // The raw content being checked (for injection detection)
  rawContent?: string;
  // Extracted values (for post-extraction checks)
  extractedValue?: unknown;
  metadata?: Record<string, unknown>;
}

export interface GuardrailResult {
  kind: GuardrailResultKind;
  guardrailId: string;
  reason?: string;
  details?: Record<string, unknown>;
}

export interface Guardrail {
  readonly id: string;
  readonly stage: GuardrailStage;
  check(ctx: GuardrailContext): Promise<GuardrailResult>;
}

// Registry — adding a guardrail = adding one file and one entry here
const guardrails: Guardrail[] = [];

export function registerGuardrail(g: Guardrail): void {
  guardrails.push(g);
}

export async function runGuardrails(
  stage: GuardrailStage,
  ctx: GuardrailContext,
): Promise<GuardrailResult[]> {
  const applicable = guardrails.filter(g => g.stage === stage);
  const results = await Promise.all(applicable.map(g => g.check(ctx)));
  return results;
}

// Returns the most severe result, or pass if all pass
export function worstResult(results: GuardrailResult[]): GuardrailResultKind {
  if (results.some(r => r.kind === "block")) return "block";
  if (results.some(r => r.kind === "flag")) return "flag";
  return "pass";
}
