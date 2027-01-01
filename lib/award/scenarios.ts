/**
 * Deterministic award strategy engine — NO arithmetic delegated to LLM.
 * Three strategies: LOWEST_COST, MOST_VALUE, BEST_VALUE.
 */

export type AwardStrategy = "LOWEST_COST" | "MOST_VALUE" | "BEST_VALUE";

export interface QuoteLineData {
  quoteLineId:          string;
  rfxLineId:            string;
  vendorId:             string;
  vendorName:           string;
  normalizedLandedCost: number; // INR per unit
  confidence:           number;
  quantity:             number;
  lineNo:               number;
}

export interface VendorMeta {
  vendorId:     string;
  vendorName:   string;
  currency:     string;   // INR | CNY | EUR
  incoterm:     string;   // EXW | FOB | CIF
  leadTimeDays: number;
  country:      string;
}

export interface VendorScore {
  vendorId:        string;
  vendorName:      string;
  coverageScore:   number; // 0-100: % of lines quoted
  priceScore:      number; // 0-100: relative price rank (100 = cheapest across all lines)
  reliabilityScore: number; // 0-100: avg extraction confidence
  termsScore:      number; // 0-100: FX risk + lead time
  totalScore:      number; // weighted composite
  coveragePct:     number; // raw %
  avgLeadDays:     number;
  fxRisk:          "LOW" | "MEDIUM" | "HIGH";
}

export interface Allocation {
  rfxLineId:   string;
  lineNo:      number;
  vendorId:    string;
  vendorName:  string;
  quoteLineId: string;
  landedInr:   number;   // total cost = normalizedLandedCost × quantity
  unitCostInr: number;
  reason:      string;
}

export interface AwardScenario {
  strategy:         AwardStrategy;
  label:            string;
  description:      string;
  allocations:      Allocation[];
  totalLandedInr:   number;
  vendorCount:      number;
  unallocatedLines: string[]; // rfxLineIds
  savingsVsWorst:   number;
  savingsPct:       number;
  vendorScores?:    VendorScore[];   // present for MOST_VALUE
  rationale:        string[];        // bullet points explaining the strategy outcome
}

export function runScenarios(
  lines: QuoteLineData[],
  vendorMeta?: VendorMeta[],
  eligibleVendorIds?: string[],
): AwardScenario[] {
  // Questionnaire-gated award: "cheapest per line, but only among vendors who
  // cleared the quality questionnaire" — filtered once here so every strategy
  // (lowest cost, most value, best value) operates on the same eligible set.
  const eligible = eligibleVendorIds
    ? lines.filter(l => eligibleVendorIds.includes(l.vendorId))
    : lines;
  return [
    runLowestCost(eligible),
    runMostValue(eligible, vendorMeta ?? []),
    runBestValue(eligible, vendorMeta ?? []),
  ];
}

// ── LOWEST_COST ───────────────────────────────────────────────────────────────
// For each line, pick the vendor with minimum normalizedLandedCost. Pure price.
function runLowestCost(lines: QuoteLineData[]): AwardScenario {
  const byLine = groupByLine(lines);
  const allocations: Allocation[] = [];
  const unallocated: string[] = [];
  const vendorShare: Record<string, number> = {};

  for (const [rfxLineId, opts] of byLine) {
    if (opts.length === 0) { unallocated.push(rfxLineId); continue; }
    const sorted = [...opts].sort((a, b) => a.normalizedLandedCost - b.normalizedLandedCost);
    const best = sorted[0];
    vendorShare[best.vendorId] = (vendorShare[best.vendorId] ?? 0) + 1;
    const pct = opts.length > 1
      ? `${((best.normalizedLandedCost - sorted[1].normalizedLandedCost) / sorted[1].normalizedLandedCost * 100).toFixed(1)}% cheaper than next`
      : "only quoted vendor";
    allocations.push(makeAllocation(best, `Cheapest landed cost (${pct})`));
  }

  const dominantVendor = Object.entries(vendorShare).sort((a, b) => b[1] - a[1])[0];
  const rationale = [
    `Allocates each line to its cheapest quoted vendor independently.`,
    dominantVendor ? `${lineById(lines, dominantVendor[0])?.vendorName ?? dominantVendor[0]} wins ${dominantVendor[1]} of ${allocations.length} lines.` : "",
    `Splits supply across ${new Set(allocations.map(a => a.vendorId)).size} vendor(s) — maximises savings, increases split-order complexity.`,
    unallocated.length > 0 ? `${unallocated.length} line(s) have no quotes.` : "All lines covered.",
  ].filter(Boolean);

  return buildScenario("LOWEST_COST", "Lowest Cost", "Award each line to its cheapest vendor. Maximum savings, no quality adjustment.", allocations, unallocated, lines, rationale);
}

// ── MOST_VALUE ────────────────────────────────────────────────────────────────
// Score each vendor holistically (coverage, price rank, confidence, FX risk,
// lead time). Award lines to the highest-scoring vendor; fill gaps with next best.
function runMostValue(lines: QuoteLineData[], vendorMeta: VendorMeta[]): AwardScenario {
  const byLine   = groupByLine(lines);
  const totalLines = byLine.size;
  const vendorIds = [...new Set(lines.map(l => l.vendorId))];

  // ── Score each vendor ──────────────────────────────────────────────────────
  const scores = vendorIds.map(vid => {
    const vLines = lines.filter(l => l.vendorId === vid);
    const meta   = vendorMeta.find(m => m.vendorId === vid);

    // Coverage: how many unique lines this vendor quotes
    const coveredLines = new Set(vLines.map(l => l.rfxLineId)).size;
    const coveragePct  = totalLines > 0 ? (coveredLines / totalLines) * 100 : 0;
    const coverageScore = coveragePct; // 0-100

    // Price score: for each quoted line, rank 1=cheapest. Higher rank = lower score.
    let totalRankScore = 0;
    let rankedLines = 0;
    for (const [, opts] of byLine) {
      const me = opts.find(o => o.vendorId === vid);
      if (!me) continue;
      const sorted = [...opts].sort((a, b) => a.normalizedLandedCost - b.normalizedLandedCost);
      const rank = sorted.findIndex(o => o.vendorId === vid) + 1; // 1 = cheapest
      const numVendors = sorted.length;
      totalRankScore += ((numVendors - rank + 1) / numVendors) * 100; // 100 if cheapest
      rankedLines++;
    }
    const priceScore = rankedLines > 0 ? totalRankScore / rankedLines : 0;

    // Reliability: avg extraction confidence
    const reliabilityScore = vLines.length > 0
      ? (vLines.reduce((s, l) => s + l.confidence, 0) / vLines.length) * 100
      : 0;

    // Terms score: FX risk + lead time
    const currency = meta?.currency ?? "INR";
    const fxRisk: "LOW" | "MEDIUM" | "HIGH" = currency === "INR" ? "LOW" : currency === "EUR" ? "MEDIUM" : "HIGH";
    const fxScore = currency === "INR" ? 100 : currency === "EUR" ? 70 : 55;

    const leadDays = meta?.leadTimeDays ?? 30;
    const leadScore = Math.max(0, 100 - (leadDays - 14) * 2.5); // 14d=100, 54d=0

    const termsScore = (fxScore * 0.6) + (leadScore * 0.4);

    const totalScore =
      coverageScore    * 0.35 +
      priceScore       * 0.30 +
      reliabilityScore * 0.20 +
      termsScore       * 0.15;

    return {
      vendorId: vid,
      vendorName: vLines[0]?.vendorName ?? vid,
      coverageScore, priceScore, reliabilityScore, termsScore, totalScore,
      coveragePct, avgLeadDays: leadDays, fxRisk,
    } satisfies VendorScore;
  });

  // Sort by total score desc
  const ranked = [...scores].sort((a, b) => b.totalScore - a.totalScore);

  // Allocate: for each line, pick highest-scoring vendor that quoted it
  const allocations: Allocation[] = [];
  const unallocated: string[] = [];

  for (const [rfxLineId, opts] of byLine) {
    const winner = ranked.find(v => opts.some(o => o.vendorId === v.vendorId));
    if (!winner) { unallocated.push(rfxLineId); continue; }
    const opt = opts.find(o => o.vendorId === winner.vendorId)!;
    const scoreSummary = `Value score ${winner.totalScore.toFixed(0)}/100 · coverage ${winner.coveragePct.toFixed(0)}% · FX risk ${winner.fxRisk}`;
    allocations.push(makeAllocation(opt, scoreSummary));
  }

  const topVendor = ranked[0];
  const rationale = [
    `Holistic vendor scorecard: coverage 35%, price rank 30%, reliability 20%, terms 15%.`,
    topVendor ? `${topVendor.vendorName} ranks #1 (score ${topVendor.totalScore.toFixed(0)}/100) — ${topVendor.coveragePct.toFixed(0)}% coverage, FX risk ${topVendor.fxRisk}.` : "",
    `Awards most lines to the best-scoring vendor; gaps filled by next-ranked vendor.`,
    ranked.length > 1 ? `Runner-up: ${ranked[1].vendorName} (score ${ranked[1].totalScore.toFixed(0)}/100).` : "",
  ].filter(Boolean);

  return buildScenario(
    "MOST_VALUE", "Most Value",
    "Rank vendors on coverage, price competitiveness, extraction confidence, FX risk, and lead time. Award lines to the highest-scoring vendor.",
    allocations, unallocated, lines, rationale, scores
  );
}

// ── BEST_VALUE ────────────────────────────────────────────────────────────────
// Per-line: pick vendor with best value score = confidence / sqrt(relative cost).
// Rewards confident quotes at competitive prices. Penalises high FX risk and long lead times.
function runBestValue(lines: QuoteLineData[], vendorMeta: VendorMeta[]): AwardScenario {
  const byLine = groupByLine(lines);
  const allocations: Allocation[] = [];
  const unallocated: string[] = [];

  for (const [rfxLineId, opts] of byLine) {
    if (opts.length === 0) { unallocated.push(rfxLineId); continue; }

    const cheapest = Math.min(...opts.map(o => o.normalizedLandedCost));

    const scored = opts.map(o => {
      const meta      = vendorMeta.find(m => m.vendorId === o.vendorId);
      const currency  = meta?.currency ?? "INR";
      const leadDays  = meta?.leadTimeDays ?? 30;

      const fxFactor  = currency === "INR" ? 1.0 : currency === "EUR" ? 0.93 : 0.88;
      const leadFactor = Math.max(0.7, 1 - (leadDays - 14) / 100);
      const relCost   = o.normalizedLandedCost / cheapest; // 1.0 = cheapest

      // Value = confidence × (1/√relCost) × fxFactor × leadFactor
      const value = o.confidence * (1 / Math.sqrt(relCost)) * fxFactor * leadFactor;
      return { ...o, value, relCost, fxFactor, leadFactor };
    });

    const best = scored.reduce((a, b) => a.value > b.value ? a : b);
    const pctFromCheapest = best.relCost > 1
      ? ` (+${((best.relCost - 1) * 100).toFixed(1)}% vs cheapest)`
      : " (cheapest)";
    allocations.push(makeAllocation(
      best,
      `Value score ${(best.value * 100).toFixed(0)} · conf ${(best.confidence * 100).toFixed(0)}%${pctFromCheapest}`
    ));
  }

  const vendors = new Set(allocations.map(a => a.vendorId));
  const cheapestScenarioTotal = [...byLine.values()]
    .reduce((s, opts) => s + (opts.length > 0 ? Math.min(...opts.map(o => o.normalizedLandedCost * o.quantity)) : 0), 0);
  const ourTotal = allocations.reduce((s, a) => s + a.landedInr, 0);
  const premiumPct = cheapestScenarioTotal > 0
    ? ((ourTotal - cheapestScenarioTotal) / cheapestScenarioTotal * 100).toFixed(1)
    : "0";

  const rationale = [
    `Per-line value score: confidence ÷ √(relative cost) × FX factor × lead-time factor.`,
    `Pays a quality premium when higher-confidence quotes justify it.`,
    `Total is ${Number(premiumPct) >= 0 ? "+" : ""}${premiumPct}% vs pure lowest-cost across shared lines.`,
    `Spreads allocation across ${vendors.size} vendor(s) based on line-level value.`,
    unallocated.length > 0 ? `${unallocated.length} line(s) uncovered.` : "All lines covered.",
  ].filter(Boolean);

  return buildScenario(
    "BEST_VALUE", "Best Value for Money",
    "Per line, balance price against confidence, FX stability, and lead time. Pays a small premium for higher-certainty quotes.",
    allocations, unallocated, lines, rationale
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function groupByLine(lines: QuoteLineData[]): Map<string, QuoteLineData[]> {
  const m = new Map<string, QuoteLineData[]>();
  for (const l of lines) {
    if (!m.has(l.rfxLineId)) m.set(l.rfxLineId, []);
    m.get(l.rfxLineId)!.push(l);
  }
  return m;
}

function lineById(lines: QuoteLineData[], vendorId: string) {
  return lines.find(l => l.vendorId === vendorId);
}

function makeAllocation(l: QuoteLineData, reason: string): Allocation {
  return {
    rfxLineId:   l.rfxLineId,
    lineNo:      l.lineNo,
    vendorId:    l.vendorId,
    vendorName:  l.vendorName,
    quoteLineId: l.quoteLineId,
    landedInr:   l.normalizedLandedCost * l.quantity,
    unitCostInr: l.normalizedLandedCost,
    reason,
  };
}

function buildScenario(
  strategy: AwardStrategy,
  label: string,
  description: string,
  allocations: Allocation[],
  unallocated: string[],
  allLines: QuoteLineData[],
  rationale: string[] = [],
  vendorScores?: VendorScore[]
): AwardScenario {
  const total      = allocations.reduce((s, a) => s + a.landedInr, 0);
  const vendorCount = new Set(allocations.map(a => a.vendorId)).size;
  return {
    strategy, label, description, allocations,
    totalLandedInr: total, vendorCount,
    unallocatedLines: unallocated,
    savingsVsWorst: 0,
    savingsPct: 0,
    rationale,
    vendorScores,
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
