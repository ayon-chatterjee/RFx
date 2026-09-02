/**
 * Deterministic award strategy engine — NO arithmetic delegated to LLM.
 * Three fixed strategies: LOWEST_COST, SPLIT_RISK, SINGLE_VENDOR.
 */

export type AwardStrategy = "LOWEST_COST" | "SPLIT_RISK" | "SINGLE_VENDOR";

export interface QuoteLineData {
  quoteLineId: string;
  rfxLineId: string;
  vendorId: string;
  vendorName: string;
  normalizedLandedCost: number; // INR per unit
  confidence: number;
  quantity: number;
  lineNo: number;
}

export interface Allocation {
  rfxLineId: string;
  lineNo: number;
  vendorId: string;
  vendorName: string;
  quoteLineId: string;
  landedInr: number; // total cost = normalizedLandedCost × quantity
  unitCostInr: number;
  reason: string;
}

export interface AwardScenario {
  strategy: AwardStrategy;
  label: string;
  allocations: Allocation[];
  totalLandedInr: number;
  vendorCount: number;
  unallocatedLines: string[]; // rfxLineIds
  savingsVsWorst: number; // absolute INR
  savingsPct: number;     // vs worst strategy among the three
}

export function runScenarios(lines: QuoteLineData[]): AwardScenario[] {
  return [
    runLowestCost(lines),
    runSplitRisk(lines),
    runSingleVendor(lines),
  ];
}

// LOWEST_COST: for each line, pick the vendor with minimum normalizedLandedCost
function runLowestCost(lines: QuoteLineData[]): AwardScenario {
  const byLine = groupByLine(lines);
  const allocations: Allocation[] = [];
  const unallocated: string[] = [];

  for (const [rfxLineId, opts] of byLine) {
    if (opts.length === 0) { unallocated.push(rfxLineId); continue; }
    const best = opts.reduce((a, b) => a.normalizedLandedCost < b.normalizedLandedCost ? a : b);
    allocations.push(makeAllocation(best, "Cheapest landed cost"));
  }

  return buildScenario("LOWEST_COST", "Lowest cost", allocations, unallocated, lines);
}

// SPLIT_RISK: split across exactly 2 vendors where possible
// Algorithm: for each line, rank vendors by cost. If best vendor already holds >50% of lines, use second-best.
// Pure deterministic: no randomness.
function runSplitRisk(lines: QuoteLineData[]): AwardScenario {
  const byLine = groupByLine(lines);
  const allocations: Allocation[] = [];
  const unallocated: string[] = [];
  const vendorLineCount: Record<string, number> = {};
  const totalLines = byLine.size;
  const cap = Math.ceil(totalLines * 0.6); // no vendor gets more than 60%

  const lineIds = Array.from(byLine.keys());

  for (const rfxLineId of lineIds) {
    const opts = byLine.get(rfxLineId) ?? [];
    if (opts.length === 0) { unallocated.push(rfxLineId); continue; }

    // Sort by cost ascending
    const sorted = [...opts].sort((a, b) => a.normalizedLandedCost - b.normalizedLandedCost);

    // Pick first vendor not exceeding cap; if all at cap, pick cheapest
    const chosen = sorted.find(o => (vendorLineCount[o.vendorId] ?? 0) < cap) ?? sorted[0];
    vendorLineCount[chosen.vendorId] = (vendorLineCount[chosen.vendorId] ?? 0) + 1;

    const isAlternate = chosen !== sorted[0];
    const premiumPct = isAlternate
      ? ((chosen.normalizedLandedCost - sorted[0].normalizedLandedCost) / sorted[0].normalizedLandedCost * 100).toFixed(1)
      : "0";

    allocations.push(makeAllocation(
      chosen,
      isAlternate
        ? `Risk diversification — ${premiumPct}% premium over cheapest`
        : "Cheapest and within vendor cap"
    ));
  }

  return buildScenario("SPLIT_RISK", "Split (risk diversification)", allocations, unallocated, lines);
}

// SINGLE_VENDOR: award entire lot to the vendor with the lowest total landed cost
function runSingleVendor(lines: QuoteLineData[]): AwardScenario {
  const byLine = groupByLine(lines);
  const unallocated: string[] = [];

  // Compute total cost per vendor across all lines they quote
  const vendorTotals: Record<string, { total: number; lines: number; vendorName: string }> = {};
  for (const [, opts] of byLine) {
    for (const o of opts) {
      if (!vendorTotals[o.vendorId]) {
        vendorTotals[o.vendorId] = { total: 0, lines: 0, vendorName: o.vendorName };
      }
      vendorTotals[o.vendorId].total += o.normalizedLandedCost * o.quantity;
      vendorTotals[o.vendorId].lines += 1;
    }
  }

  // Pick vendor who quotes the most lines at lowest total
  const totalLines = byLine.size;
  const eligible = Object.entries(vendorTotals)
    .filter(([, v]) => v.lines === totalLines) // full coverage required
    .sort((a, b) => a[1].total - b[1].total);

  const allocations: Allocation[] = [];

  if (eligible.length === 0) {
    // No single vendor has full coverage — pick best-coverage vendor, flag gaps
    const [bestVendorId] = Object.entries(vendorTotals)
      .sort((a, b) => b[1].lines - a[1].lines || a[1].total - b[1].total)[0] ?? [];

    for (const [rfxLineId, opts] of byLine) {
      const opt = opts.find(o => o.vendorId === bestVendorId);
      if (!opt) { unallocated.push(rfxLineId); continue; }
      allocations.push(makeAllocation(opt, "Single-vendor award (partial coverage)"));
    }
  } else {
    const [bestVendorId] = eligible[0];
    for (const [rfxLineId, opts] of byLine) {
      const opt = opts.find(o => o.vendorId === bestVendorId);
      if (!opt) { unallocated.push(rfxLineId); continue; }
      allocations.push(makeAllocation(opt, "Single-vendor award — lowest total cost"));
    }
  }

  return buildScenario("SINGLE_VENDOR", "Single vendor", allocations, unallocated, lines);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function groupByLine(lines: QuoteLineData[]): Map<string, QuoteLineData[]> {
  const m = new Map<string, QuoteLineData[]>();
  for (const l of lines) {
    if (!m.has(l.rfxLineId)) m.set(l.rfxLineId, []);
    m.get(l.rfxLineId)!.push(l);
  }
  return m;
}

function makeAllocation(l: QuoteLineData, reason: string): Allocation {
  return {
    rfxLineId: l.rfxLineId,
    lineNo: l.lineNo,
    vendorId: l.vendorId,
    vendorName: l.vendorName,
    quoteLineId: l.quoteLineId,
    landedInr: l.normalizedLandedCost * l.quantity,
    unitCostInr: l.normalizedLandedCost,
    reason,
  };
}

function buildScenario(
  strategy: AwardStrategy,
  label: string,
  allocations: Allocation[],
  unallocated: string[],
  allLines: QuoteLineData[]
): AwardScenario {
  const total = allocations.reduce((s, a) => s + a.landedInr, 0);
  const vendorCount = new Set(allocations.map(a => a.vendorId)).size;
  return {
    strategy,
    label,
    allocations,
    totalLandedInr: total,
    vendorCount,
    unallocatedLines: unallocated,
    savingsVsWorst: 0, // filled in by caller after all three are computed
    savingsPct: 0,
  };
}

export function computeSavings(scenarios: AwardScenario[]): AwardScenario[] {
  const totals = scenarios.map(s => s.totalLandedInr).filter(t => t > 0);
  if (totals.length === 0) return scenarios;
  const worst = Math.max(...totals);
  return scenarios.map(s => ({
    ...s,
    savingsVsWorst: worst - s.totalLandedInr,
    savingsPct: worst > 0 ? ((worst - s.totalLandedInr) / worst) * 100 : 0,
  }));
}
