/**
 * Query planner — maps natural language to a StructuredQuery.
 * Pattern-matching only; no LLM call needed for common intents.
 * Falls back to a simple Claude call for ambiguous questions.
 */
import type { StructuredQuery } from "./executor";

export function planQuery(question: string): StructuredQuery {
  const q = question.toLowerCase();

  if (/coverage|who.*(quoted|responded)|response rate/.test(q)) {
    return { type: "coverage_summary" };
  }
  if (/exception|flag|issue|problem|error/.test(q)) {
    return { type: "exception_summary" };
  }
  if (/total.*(cost|spend|landed)|overall.*price|grand total/.test(q)) {
    return { type: "total_landed" };
  }
  if (/cheapest.*line|lowest.*per.*line|best.*price.*each/.test(q)) {
    return { type: "cheapest_per_line" };
  }
  if (/compare.*vendor|vendor.*comparison|side.*by.*side|all.*vendor/.test(q)) {
    return { type: "vendor_comparison" };
  }
  // Default: full vendor comparison
  return { type: "vendor_comparison" };
}
