import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { runScenarios, computeSavings } from "@/lib/award/scenarios";
import type { QuoteLineData } from "@/lib/award/scenarios";
import AwardPanel from "./AwardPanel";

export default async function AwardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const rfxLines = await db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } });
  const quotes = await db.quote.findMany({
    where: { eventId: id, isCurrent: true },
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

  const existingDecision = await db.awardDecision.findUnique({
    where: { eventId: id },
  });

  return (
    <AwardPanel
      eventId={id}
      scenarios={scenarios}
      existingDecision={existingDecision
        ? {
            id: existingDecision.id,
            rationale: existingDecision.rationale,
            allocations: JSON.parse(existingDecision.allocations),
            overridden: existingDecision.overridden,
            overrideReason: existingDecision.overrideReason ?? undefined,
            decidedAt: existingDecision.decidedAt.toISOString(),
          }
        : null}
      rfxLineCount={rfxLines.length}
    />
  );
}
