import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runScenarios, computeSavings } from "@/lib/award/scenarios";
import { buildRationale } from "@/lib/award/rationale";
import { log } from "@/lib/audit/log";
import type { AwardStrategy, QuoteLineData } from "@/lib/award/scenarios";

export async function POST(req: NextRequest) {
  const { eventId, strategy, overrideReason, eligibleVendorIds } = await req.json() as {
    eventId: string;
    strategy: AwardStrategy;
    overrideReason?: string;
    eligibleVendorIds?: string[];
  };

  const event = await db.rfxEvent.findUnique({ where: { id: eventId } });
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  // Load all quoted lines for the event
  const rfxLines = await db.rfxLine.findMany({ where: { eventId }, orderBy: { lineNo: "asc" } });
  const quotes = await db.quote.findMany({
    where: { eventId, isCurrent: true },
    include: { lines: { include: { rfxLine: true } }, vendor: true },
  });

  const inputLines: QuoteLineData[] = [];
  for (const quote of quotes) {
    for (const ql of quote.lines) {
      if (ql.state !== "QUOTED" || ql.normalizedLandedCost == null || ql.rfxLineId == null) continue;
      const rfxLine = rfxLines.find(l => l.id === ql.rfxLineId);
      if (!rfxLine) continue;
      inputLines.push({
        quoteLineId: ql.id,
        rfxLineId: ql.rfxLineId,
        vendorId: quote.vendorId,
        vendorName: quote.vendor.name,
        normalizedLandedCost: ql.normalizedLandedCost,
        confidence: ql.confidence ?? 0.5,
        quantity: rfxLine.quantity,
        lineNo: rfxLine.lineNo,
      });
    }
  }

  if (inputLines.length === 0) {
    return NextResponse.json({ error: "No quoted lines to award" }, { status: 422 });
  }

  const scenarios = computeSavings(runScenarios(inputLines, undefined, eligibleVendorIds));
  const chosen = scenarios.find(s => s.strategy === strategy);
  if (!chosen) return NextResponse.json({ error: "Unknown strategy" }, { status: 400 });

  const rationale = buildRationale(chosen, scenarios);

  const allocations = chosen.allocations.map(a => ({
    rfxLineId: a.rfxLineId,
    vendorId: a.vendorId,
    quoteLineId: a.quoteLineId,
    reason: a.reason,
    landed_inr: a.landedInr,
  }));

  const isOverride = !!overrideReason;

  const decision = await db.awardDecision.upsert({
    where: { eventId },
    create: {
      eventId,
      allocations: JSON.stringify(allocations),
      rationale,
      overridden: isOverride,
      overrideReason: overrideReason ?? null,
    },
    update: {
      allocations: JSON.stringify(allocations),
      rationale,
      overridden: isOverride,
      overrideReason: overrideReason ?? null,
      decidedAt: new Date(),
    },
  });

  await db.rfxEvent.update({
    where: { id: eventId },
    data: { status: "AWARDED" },
  });

  await log({
    eventId,
    actor: "buyer",
    action: "award.decision",
    payload: {
      strategy,
      overrideReason,
      totalLandedInr: chosen.totalLandedInr,
      allocations: allocations.length,
      questionnaireGated: !!eligibleVendorIds,
      eligibleVendorIds,
    },
  });

  return NextResponse.json({ ok: true, decisionId: decision.id, rationale, scenarios });
}

// GET: return scenarios for preview without saving
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get("eventId");
  if (!eventId) return NextResponse.json({ error: "eventId required" }, { status: 400 });

  const rfxLines = await db.rfxLine.findMany({ where: { eventId }, orderBy: { lineNo: "asc" } });
  const quotes = await db.quote.findMany({
    where: { eventId, isCurrent: true },
    include: { lines: true, vendor: true },
  });

  const inputLines: QuoteLineData[] = [];
  for (const quote of quotes) {
    for (const ql of quote.lines) {
      if (ql.state !== "QUOTED" || ql.normalizedLandedCost == null || ql.rfxLineId == null) continue;
      const rfxLine = rfxLines.find(l => l.id === ql.rfxLineId);
      if (!rfxLine) continue;
      inputLines.push({
        quoteLineId: ql.id,
        rfxLineId: ql.rfxLineId,
        vendorId: quote.vendorId,
        vendorName: quote.vendor.name,
        normalizedLandedCost: ql.normalizedLandedCost,
        confidence: ql.confidence ?? 0.5,
        quantity: rfxLine.quantity,
        lineNo: rfxLine.lineNo,
      });
    }
  }

  const scenarios = computeSavings(runScenarios(inputLines));
  return NextResponse.json({ scenarios });
}
