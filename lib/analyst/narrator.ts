/**
 * Converts structured query results into readable prose.
 * Deterministic template approach — no LLM for arithmetic.
 * Claude is called ONLY for the user-facing narrative summary.
 */
import { fmt } from "@/lib/utils";

export function narrate(result: Record<string, unknown>): string {
  const type = result.type as string;

  if (type === "coverage") {
    const rows = result.rows as Array<{ vendor: string; quoted: number; total: number; pct: string; country: string }>;
    const lines: string[] = [`Coverage summary across ${result.totalLines} lines:`];
    for (const r of rows) {
      lines.push(`• ${r.vendor} (${r.country}): ${r.quoted}/${r.total} lines quoted (${r.pct})`);
    }
    return lines.join("\n");
  }

  if (type === "exceptions") {
    const open = result.open as number;
    const total = result.total as number;
    const byType = result.byType as Record<string, number>;
    const topImpact = result.topImpact as Array<{ type: string; reason: string; impact: string }>;
    const lines = [`There are ${open} open exceptions (${total} total).`];
    if (Object.keys(byType).length > 0) {
      lines.push("Breakdown: " + Object.entries(byType).map(([k, v]) => `${v} ${k}`).join(", ") + ".");
    }
    if (topImpact.length > 0) {
      lines.push("Highest-impact exceptions:");
      for (const e of topImpact) lines.push(`• ${e.type}: ${e.reason} (${e.impact})`);
    }
    return lines.join("\n");
  }

  if (type === "cheapest_per_line") {
    const rows = result.rows as Array<{ lineNo: number; description: string; cheapestVendor: string; costPerUnit: string; quoteCount: number }>;
    const lines = ["Cheapest vendor per line:"];
    for (const r of rows) {
      lines.push(`• Line ${r.lineNo} (${r.description.slice(0, 40)}…): ${r.cheapestVendor} at ${r.costPerUnit} (${r.quoteCount} quote${r.quoteCount !== 1 ? "s" : ""})`);
    }
    return lines.join("\n");
  }

  if (type === "vendor_comparison") {
    const rows = result.rows as Array<{ vendor: string; quotedLines: number; totalLandedInr: string; avgConfidence: string }>;
    const lines = ["Vendor comparison:"];
    for (const r of rows) {
      lines.push(`• ${r.vendor}: ${r.quotedLines} lines, ${r.totalLandedInr} total landed, avg confidence ${r.avgConfidence}`);
    }
    return lines.join("\n");
  }

  if (type === "total_landed") {
    return `Lowest-cost total landed cost across all lines: ${result.totalLandedInr}. This is the sum of the cheapest per-line landed costs (${result.note}).`;
  }

  // Generic fallback — JSON dump
  return JSON.stringify(result, null, 2);
}
