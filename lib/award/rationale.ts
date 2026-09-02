import type { AwardScenario, Allocation } from "./scenarios";
import { fmt } from "@/lib/utils";

/**
 * Generates the buyer-facing rationale text for a chosen scenario.
 * The LLM is NOT called here — this is pure deterministic template rendering.
 * Narrative is factual: numbers come from the allocation engine, not inference.
 */
export function buildRationale(scenario: AwardScenario, chosen: AwardScenario[]): string {
  const lines: string[] = [];

  lines.push(`Award strategy: ${scenario.label}`);
  lines.push(`Total landed cost (INR): ₹${fmt(scenario.totalLandedInr, 0)}`);
  lines.push(`Vendors: ${scenario.vendorCount}`);
  lines.push(`Lines allocated: ${scenario.allocations.length}`);

  if (scenario.unallocatedLines.length > 0) {
    lines.push(`Lines without a quote: ${scenario.unallocatedLines.length} — manual review required`);
  }

  if (scenario.savingsVsWorst > 0) {
    lines.push(
      `Savings vs. worst scenario: ₹${fmt(scenario.savingsVsWorst, 0)} (${fmt(scenario.savingsPct, 1)}%)`
    );
  }

  lines.push("\nLine-by-line allocation:");
  const byVendor: Record<string, Allocation[]> = {};
  for (const a of scenario.allocations) {
    (byVendor[a.vendorName] ||= []).push(a);
  }
  for (const [vendor, allocs] of Object.entries(byVendor)) {
    const vendorTotal = allocs.reduce((s, a) => s + a.landedInr, 0);
    lines.push(`  ${vendor}: ${allocs.length} lines, ₹${fmt(vendorTotal, 0)} total`);
    for (const a of allocs.slice(0, 5)) {
      lines.push(`    Line ${a.lineNo}: ₹${fmt(a.unitCostInr, 2)}/unit — ${a.reason}`);
    }
    if (allocs.length > 5) {
      lines.push(`    … and ${allocs.length - 5} more lines`);
    }
  }

  const alternatives = chosen.filter(s => s.strategy !== scenario.strategy);
  if (alternatives.length > 0) {
    lines.push("\nAlternative scenarios considered:");
    for (const alt of alternatives) {
      const diff = alt.totalLandedInr - scenario.totalLandedInr;
      const sign = diff > 0 ? "+" : "";
      lines.push(
        `  ${alt.label}: ₹${fmt(alt.totalLandedInr, 0)} (${sign}₹${fmt(Math.abs(diff), 0)} vs chosen)`
      );
    }
  }

  return lines.join("\n");
}
