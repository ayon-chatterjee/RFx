// Auto-registration of all guardrails
import { registerGuardrail } from "./registry";
import { injectionGuardrail } from "./injection";
import { provenanceGuardrail } from "./provenance";
import { outlierGuardrail } from "./outlier";
import { costCapGuardrail } from "./costCap";

registerGuardrail(injectionGuardrail);
registerGuardrail(provenanceGuardrail);
registerGuardrail(outlierGuardrail);
registerGuardrail(costCapGuardrail);

export { runGuardrails, worstResult } from "./registry";
export { recordTokenSpend, getEventSpend } from "./costCap";
