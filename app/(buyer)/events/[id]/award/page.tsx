import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { runScenarios, computeSavings } from "@/lib/award/scenarios";
import type { QuoteLineData, VendorMeta } from "@/lib/award/scenarios";
import AwardPanel from "./AwardPanel";

export default async function AwardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const rfxLines = await db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } });
  const quotes   = await db.quote.findMany({
    where: { eventId: id, isCurrent: true },
    include: { lines: true, vendor: true, responses: true },
  });

  const inputLines: QuoteLineData[] = [];
  const vendorMeta: VendorMeta[]    = [];
  const seenVendors = new Set<string>();
  // gateResult: true = cleared, false = failed, null/undefined = no response yet (review)
  const vendorGateStatus: Record<string, boolean | null> = {};

  for (const quote of quotes) {
    if (!seenVendors.has(quote.vendorId)) {
      seenVendors.add(quote.vendorId);
      vendorMeta.push({
        vendorId:     quote.vendorId,
        vendorName:   quote.vendor.name,
        currency:     quote.currency,
        incoterm:     quote.incoterm,
        leadTimeDays: quote.leadTimeDays ?? 30,
        country:      quote.vendor.country,
      });
      const response = quote.responses[0];
      vendorGateStatus[quote.vendorId] = response ? response.gateResult : null;
    }

    for (const ql of quote.lines) {
      if (ql.state !== "QUOTED" || ql.normalizedLandedCost == null || ql.rfxLineId == null) continue;
      const rfxLine = rfxLines.find(l => l.id === ql.rfxLineId);
      if (!rfxLine) continue;
      inputLines.push({
        quoteLineId:          ql.id,
        rfxLineId:            ql.rfxLineId,
        vendorId:             quote.vendorId,
        vendorName:           quote.vendor.name,
        normalizedLandedCost: ql.normalizedLandedCost,
        confidence:           ql.confidence ?? 0.5,
        quantity:             rfxLine.quantity,
        lineNo:               rfxLine.lineNo,
      });
    }
  }

  const eligibleVendorIds = Object.entries(vendorGateStatus)
    .filter(([, gate]) => gate === true)
    .map(([vendorId]) => vendorId);

  const scenarios = computeSavings(runScenarios(inputLines, vendorMeta));
  const gatedScenarios = computeSavings(runScenarios(inputLines, vendorMeta, eligibleVendorIds));

  const existingDecision = await db.awardDecision.findUnique({ where: { eventId: id } });

  // Build rfxLineMap for the panel
  const rfxLineMap = Object.fromEntries(rfxLines.map(l => [l.id, { lineNo: l.lineNo, description: l.description }]));
  const vendorNameById = Object.fromEntries(vendorMeta.map(v => [v.vendorId, v.vendorName]));

  return (
    <AwardPanel
      eventId={id}
      scenarios={scenarios}
      gatedScenarios={gatedScenarios}
      vendorGateStatus={vendorGateStatus}
      vendorNameById={vendorNameById}
      rfxLineCount={rfxLines.length}
      rfxLineMap={rfxLineMap}
      existingDecision={existingDecision
        ? {
            id:            existingDecision.id,
            rationale:     existingDecision.rationale,
            allocations:   JSON.parse(existingDecision.allocations),
            overridden:    existingDecision.overridden,
            overrideReason: existingDecision.overrideReason ?? undefined,
            decidedAt:     existingDecision.decidedAt.toISOString(),
          }
        : null}
    />
  );
}
