import type { Guardrail, GuardrailContext, GuardrailResult } from "./registry";
import type { ExtractedQuote } from "@/lib/extract/schemas";

// Every extracted value must have non-empty provenance
export const provenanceGuardrail: Guardrail = {
  id: "provenance-required",
  stage: "extract",

  async check(ctx: GuardrailContext): Promise<GuardrailResult> {
    const quote = ctx.extractedValue as ExtractedQuote | undefined;
    if (!quote) return { kind: "pass", guardrailId: this.id };

    const missingProvenance: string[] = [];

    for (const line of quote.lines) {
      if (line.state === "QUOTED" && line.rawUnitPrice.value !== null) {
        if (!line.rawUnitPrice.provenance.snippet) {
          missingProvenance.push(`line ${line.vendorLineRef}: rawUnitPrice has empty snippet`);
        }
        if (!line.rawUnitPrice.provenance.artifactId) {
          missingProvenance.push(`line ${line.vendorLineRef}: rawUnitPrice missing artifactId`);
        }
      }
    }

    if (missingProvenance.length > 0) {
      return {
        kind: "block",
        guardrailId: this.id,
        reason: "Extracted values missing required provenance",
        details: { fields: missingProvenance },
      };
    }

    return { kind: "pass", guardrailId: this.id };
  },
};
