import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import CompareGrid from "./CompareGrid";
import AssumptionsBar from "./AssumptionsBar";

export default async function ComparePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const [event, rfxLines, vendors, quotes] = await Promise.all([
    db.rfxEvent.findUnique({ where: { id } }),
    db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } }),
    db.vendor.findMany({
      where: { dispatches: { some: { eventId: id } } },
      orderBy: { name: "asc" },
    }),
    db.quote.findMany({
      where: { eventId: id, isCurrent: true },
      include: {
        lines: { include: { rfxLine: true } },
        discounts: true,
        charges: true,
        vendor: true,
      },
    }),
  ]);

  if (!event) notFound();

  // Build quotesByVendor map
  const quoteByVendor = Object.fromEntries(quotes.map(q => [q.vendorId, q]));

  // For each rfxLine × vendor, find the quoteLine
  const gridData = rfxLines.map(line => {
    const cells = vendors.map(vendor => {
      const quote = quoteByVendor[vendor.id];
      if (!quote) return { state: "AWAITING" as const, vendorId: vendor.id };
      const ql = quote.lines.find(l => l.rfxLineId === line.id);
      if (!ql) return { state: "NOT_QUOTED" as const, vendorId: vendor.id, quoteId: quote.id };
      return {
        state: ql.state as string,
        vendorId: vendor.id,
        quoteId: quote.id,
        quoteLineId: ql.id,
        normalizedLandedCost: ql.normalizedLandedCost,
        rawUnitPrice: ql.rawUnitPrice,
        rawCurrency: ql.rawCurrency,
        rawUom: ql.rawUom,
        confidence: ql.confidence,
        provenance: ql.provenance,
        assumptions: ql.assumptions,
      };
    });

    // Find the minimum landed cost among QUOTED cells
    const quotedCosts = cells
      .filter(c => c.state === "QUOTED" && c.normalizedLandedCost !== null && c.normalizedLandedCost !== undefined)
      .map(c => c.normalizedLandedCost as number);
    const minCost = quotedCosts.length > 0 ? Math.min(...quotedCosts) : null;

    return { rfxLine: line, cells, minCost };
  });

  // Compute coverage: how many rfxLines each vendor has quoted
  const vendorCoverage = vendors.map(v => {
    const quoted = gridData.filter(row =>
      row.cells.find(c => c.vendorId === v.id && c.state === "QUOTED")
    ).length;
    return { vendorId: v.id, quoted, total: rfxLines.length };
  });

  // Collect open exceptions count
  const exceptionsCount = await db.exception.count({ where: { eventId: id, status: "OPEN" } });

  // Collect FX rates (from current quotes)
  const fxRates = quotes
    .filter(q => q.fxRate !== null)
    .map(q => ({ vendor: q.vendor.name, currency: q.currency, rate: q.fxRate!, date: q.fxRateDate }));

  return (
    <div className="flex flex-col gap-4">
      <AssumptionsBar
        eventCurrency={event.currency}
        fxRates={fxRates}
        exceptionsCount={exceptionsCount}
        eventId={id}
      />
      <CompareGrid
        rfxLines={rfxLines.map(l => ({
          id:             l.id,
          lineNo:         l.lineNo,
          description:    l.description,
          uom:            l.uom,
          quantity:       l.quantity,
          hsCode:         l.hsCode ?? undefined,
          buyerPartNo:    l.buyerPartNo ?? null,
          moq:            l.moq ?? null,
          targetPrice:    l.targetPrice ?? null,
          targetCurrency: l.targetCurrency ?? null,
          isGateItem:     l.isGateItem,
          sampleRequired: l.sampleRequired,
          material:       l.material ?? null,
        }))}
        vendors={vendors.map(v => ({
          id: v.id,
          name: v.name,
          country: v.country,
          currency: v.currency,
          incoterm: v.incoterm ?? "EXW",
        }))}
        gridData={gridData}
        vendorCoverage={vendorCoverage}
        eventId={id}
      />
    </div>
  );
}
