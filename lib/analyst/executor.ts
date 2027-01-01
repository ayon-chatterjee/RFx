/**
 * Analyst executor — runs structured queries against the database.
 * All aggregation is done in TypeScript (no LLM arithmetic).
 */
import { db } from "@/lib/db";
import { fmt } from "@/lib/utils";

export type StructuredQuery =
  | { type: "vendor_comparison"; rfxLineId?: string }
  | { type: "cheapest_per_line"; vendorId?: string }
  | { type: "coverage_summary" }
  | { type: "exception_summary" }
  | { type: "total_landed"; strategy?: "LOWEST_COST" }
  | { type: "vendor_detail"; vendorId: string }
  | { type: "line_detail"; rfxLineId: string };

export async function executeQuery(
  eventId: string,
  query: StructuredQuery
): Promise<Record<string, unknown>> {
  switch (query.type) {
    case "coverage_summary":
      return coverageSummary(eventId);
    case "exception_summary":
      return exceptionSummary(eventId);
    case "cheapest_per_line":
      return cheapestPerLine(eventId, query.vendorId);
    case "vendor_comparison":
      return vendorComparison(eventId, query.rfxLineId);
    case "total_landed":
      return totalLanded(eventId);
    case "vendor_detail":
      return vendorDetail(eventId, query.vendorId);
    case "line_detail":
      return lineDetail(eventId, query.rfxLineId);
    default:
      return { error: "Unknown query type" };
  }
}

async function coverageSummary(eventId: string) {
  const [vendors, rfxLines, quotes] = await Promise.all([
    db.vendor.findMany({ where: { dispatches: { some: { eventId } } } }),
    db.rfxLine.findMany({ where: { eventId } }),
    db.quote.findMany({
      where: { eventId, isCurrent: true },
      include: { lines: true, vendor: true },
    }),
  ]);

  const rows = vendors.map(v => {
    const q = quotes.find(q => q.vendorId === v.id);
    const quotedLines = q?.lines.filter(l => l.state === "QUOTED").length ?? 0;
    const pctNum = Math.round((quotedLines / rfxLines.length) * 100);
    return {
      vendor: v.name,
      country: v.country,
      quoted: quotedLines,
      total: rfxLines.length,
      pct: `${pctNum}%`,
      pctNum, // raw value for charting — the LLM never sees or computes this
    };
  });

  return { type: "coverage", rows, totalLines: rfxLines.length };
}

async function exceptionSummary(eventId: string) {
  const exceptions = await db.exception.findMany({ where: { eventId } });
  const open = exceptions.filter(e => e.status === "OPEN");
  const byType: Record<string, number> = {};
  for (const e of open) byType[e.type] = (byType[e.type] ?? 0) + 1;
  const topImpact = open
    .filter(e => e.rupeeImpact != null)
    .sort((a, b) => (b.rupeeImpact ?? 0) - (a.rupeeImpact ?? 0))
    .slice(0, 5)
    .map(e => ({ type: e.type, reason: e.reason, impact: `₹${fmt(e.rupeeImpact!, 0)}` }));
  return { type: "exceptions", open: open.length, total: exceptions.length, byType, topImpact };
}

async function cheapestPerLine(eventId: string, vendorId?: string) {
  const rfxLines = await db.rfxLine.findMany({ where: { eventId }, orderBy: { lineNo: "asc" } });
  const quotes = await db.quote.findMany({
    where: { eventId, isCurrent: true, ...(vendorId ? { vendorId } : {}) },
    include: { lines: true, vendor: true },
  });

  const rows = rfxLines.map(line => {
    const candidates = quotes
      .flatMap(q => q.lines.map(ql => ({ ...ql, vendorName: q.vendor.name })))
      .filter(ql => ql.rfxLineId === line.id && ql.state === "QUOTED" && ql.normalizedLandedCost != null)
      .sort((a, b) => (a.normalizedLandedCost ?? 0) - (b.normalizedLandedCost ?? 0));
    const best = candidates[0];
    return {
      lineNo: line.lineNo,
      description: line.description,
      cheapestVendor: best?.vendorName ?? "No quotes",
      costPerUnit: best?.normalizedLandedCost != null ? `₹${fmt(best.normalizedLandedCost, 2)}` : "—",
      costPerUnitNum: best?.normalizedLandedCost ?? null, // raw value for charting
      quoteCount: candidates.length,
    };
  });

  return { type: "cheapest_per_line", rows };
}

async function vendorComparison(eventId: string, rfxLineId?: string) {
  const filter = rfxLineId ? { rfxLineId } : {};
  const quotes = await db.quote.findMany({
    where: { eventId, isCurrent: true },
    include: { lines: { where: filter }, vendor: true },
  });

  const rows = quotes
    .filter(q => q.lines.length > 0)
    .map(q => {
      const quoted = q.lines.filter(l => l.state === "QUOTED");
      const totalCost = quoted.reduce((s, l) => s + (l.normalizedLandedCost ?? 0), 0);
      const avgConf = quoted.reduce((s, l) => s + (l.confidence ?? 0), 0) / (quoted.length || 1);
      return {
        vendor: q.vendor.name,
        country: q.vendor.country,
        currency: q.currency,
        incoterm: q.incoterm,
        quotedLines: quoted.length,
        totalLandedInr: `₹${fmt(totalCost, 0)}`,
        totalLandedInrNum: totalCost, // raw value for charting
        avgConfidence: `${Math.round(avgConf * 100)}%`,
      };
    })
    .sort((a, b) => a.vendor.localeCompare(b.vendor));

  return { type: "vendor_comparison", rows, rfxLineId: rfxLineId ?? "all" };
}

async function totalLanded(eventId: string) {
  const quotes = await db.quote.findMany({
    where: { eventId, isCurrent: true },
    include: { lines: true, vendor: true },
  });
  const rfxLines = await db.rfxLine.findMany({ where: { eventId } });

  let lowestCostTotal = 0;
  for (const line of rfxLines) {
    const costs = quotes
      .flatMap(q => q.lines.filter(l => l.rfxLineId === line.id && l.state === "QUOTED" && l.normalizedLandedCost != null))
      .map(l => (l.normalizedLandedCost ?? 0) * line.quantity);
    if (costs.length > 0) lowestCostTotal += Math.min(...costs);
  }

  return {
    type: "total_landed",
    strategy: "LOWEST_COST",
    totalLandedInr: `₹${fmt(lowestCostTotal, 0)}`,
    lines: rfxLines.length,
    note: "Sum of cheapest per-line landed costs",
  };
}

async function vendorDetail(eventId: string, vendorId: string) {
  const vendor = await db.vendor.findUnique({ where: { id: vendorId } });
  if (!vendor) return { error: "Vendor not found" };

  const quote = await db.quote.findFirst({
    where: { eventId, vendorId, isCurrent: true },
    include: {
      lines: { include: { rfxLine: true } },
      discounts: true,
      charges: true,
    },
  });

  if (!quote) return { vendor: vendor.name, quote: null, message: "No current quote" };

  const quotedLines = quote.lines.filter(l => l.state === "QUOTED");
  const totalCost = quotedLines.reduce((s, l) => s + (l.normalizedLandedCost ?? 0), 0);

  return {
    vendor: vendor.name,
    country: vendor.country,
    currency: quote.currency,
    incoterm: quote.incoterm,
    quotedLines: quotedLines.length,
    totalLandedInr: `₹${fmt(totalCost, 0)}`,
    discounts: quote.discounts.length,
    charges: quote.charges.length,
    leadTimeDays: quote.leadTimeDays,
    validityDays: quote.validityDays,
  };
}

async function lineDetail(eventId: string, rfxLineId: string) {
  const line = await db.rfxLine.findUnique({ where: { id: rfxLineId } });
  if (!line) return { error: "Line not found" };

  const quoteLines = await db.quoteLine.findMany({
    where: { rfxLineId, quote: { eventId, isCurrent: true } },
    include: { quote: { include: { vendor: true } } },
    orderBy: { normalizedLandedCost: "asc" },
  });

  return {
    line: { lineNo: line.lineNo, description: line.description, uom: line.uom, quantity: line.quantity },
    quotes: quoteLines.map(ql => ({
      vendor: ql.quote.vendor.name,
      state: ql.state,
      unitCostInr: ql.normalizedLandedCost != null ? `₹${fmt(ql.normalizedLandedCost, 2)}` : "—",
      rawPrice: ql.rawUnitPrice != null ? `${ql.rawCurrency} ${fmt(ql.rawUnitPrice, 2)}/${ql.rawUom}` : "—",
      confidence: ql.confidence != null ? `${Math.round(ql.confidence * 100)}%` : "—",
    })),
  };
}
