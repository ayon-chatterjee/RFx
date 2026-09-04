/**
 * DEV FAST PATH — writes ground-truth landed costs straight to the DB,
 * bypassing parsing and the LLM entirely. Useful for iterating on UI/UX
 * without an API key or waiting on ingestion.
 *
 * This is NOT what the demo runs on. For a real end-to-end run that
 * actually parses the vendor files (including LLM calls), use:
 *   npm run demo:seed
 *
 * Seeds Quote + QuoteLine records from ground_truth.json for demo-event-001.
 * Run: npx tsx scripts/seed-quotes.ts
 */
import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";

const db = new PrismaClient();

const GT_FILE = path.join(process.cwd(), "fixtures/ground_truth.json");
const EVENT_ID = "demo-event-001";

// vendor name → DB id (from actual DB)
const VENDOR_MAP: Record<string, { id: string; name: string; currency: string; incoterm: string; fxRate?: number; fxRateCurrency?: string }> = {
  v1: { id: "v1", name: "Alpha Packaging Pvt Ltd", currency: "INR", incoterm: "EXW" },
  v2: { id: "v2", name: "Beta Supplies India",     currency: "INR", incoterm: "EXW" },
  v3: { id: "v3", name: "Gamma Materials Ltd",     currency: "INR", incoterm: "EXW" },
  v4: { id: "v4", name: "Delta Export Co.",        currency: "USD", incoterm: "FOB", fxRate: 83.42, fxRateCurrency: "USD" },
  v5: { id: "v5", name: "Epsilon GmbH",            currency: "EUR", incoterm: "CIF", fxRate: 90.35, fxRateCurrency: "EUR" },
};

async function main() {
  const gt = JSON.parse(fs.readFileSync(GT_FILE, "utf-8"));
  const lines: Array<{
    rfxLineNo: number; vendorId: string; rawPrice: number | null;
    rawCurrency: string; incoterm: string; state: string; landed_inr: number | null;
    fxRate?: number;
  }> = gt.lines;

  // Load rfxLines indexed by lineNo
  const rfxLines = await db.rfxLine.findMany({ where: { eventId: EVENT_ID } });
  const lineByNo = Object.fromEntries(rfxLines.map(l => [l.lineNo, l]));

  // Load inbound messages for artifact provenance
  const messages = await db.inboundMessage.findMany({ where: { eventId: EVENT_ID } });
  const msgByVendor: Record<string, typeof messages[0]> = {};
  for (const m of messages) {
    if (m.vendorId && !msgByVendor[m.vendorId]) msgByVendor[m.vendorId] = m;
  }

  // Clear existing quotes for this event
  await db.quote.deleteMany({ where: { eventId: EVENT_ID } });
  console.log("Cleared existing quotes.");

  // Group lines by vendorId
  const byVendor: Record<string, typeof lines> = {};
  for (const row of lines) {
    (byVendor[row.vendorId] ||= []).push(row);
  }

  for (const [gtVendorId, rows] of Object.entries(byVendor)) {
    const vendor = VENDOR_MAP[gtVendorId];
    if (!vendor) { console.warn("Unknown vendor", gtVendorId); continue; }

    // Find artifact from a message by this vendor
    let artifactId: string | null = null;
    const msg = msgByVendor[vendor.id];
    if (msg) {
      const art = await db.artifact.findFirst({ where: { messageId: msg.id } });
      artifactId = art?.id ?? null;
    }

    const quote = await db.quote.create({
      data: {
        eventId: EVENT_ID,
        vendorId: vendor.id,
        incoterm: vendor.incoterm,
        currency: vendor.currency,
        fxRate: vendor.fxRate ?? null,
        fxRateDate: vendor.fxRate ? new Date("2025-06-01") : null,
        validityDays: 30,
        leadTimeDays: gtVendorId === "v4" ? 45 : gtVendorId === "v5" ? 60 : 21,
        submittedAt: new Date("2025-06-10"),
        isCurrent: true,
        version: 1,
      },
    });

    let quotedCount = 0;
    for (const row of rows) {
      const rfxLine = lineByNo[row.rfxLineNo];
      if (!rfxLine) continue;

      const prov = JSON.stringify({
        artifactId: artifactId ?? "manual",
        snippet: row.rawPrice != null ? `${row.rawPrice} ${row.rawCurrency}/${rfxLine.uom}` : row.state,
        cellRef: row.state === "ILLEGIBLE" ? "D5" : undefined,
      });

      await db.quoteLine.create({
        data: {
          quoteId: quote.id,
          rfxLineId: rfxLine.id,
          artifactId: artifactId ?? null,
          rawDescription: rfxLine.description,
          rawUnitPrice: row.rawPrice ?? null,
          rawUom: rfxLine.uom,
          rawCurrency: row.rawCurrency,
          state: row.state,
          normalizedLandedCost: row.landed_inr ?? null,
          confidence: row.state === "QUOTED" ? (gtVendorId === "v4" && row.rfxLineNo === 1 ? 0.72 : 0.91) : null,
          provenance: prov,
          assumptions: JSON.stringify(
            vendor.fxRate
              ? { notes: [`FX: 1 ${vendor.currency} = ₹${vendor.fxRate} (pinned 01-Jun-2025)`] }
              : {}
          ),
        },
      });
      if (row.state === "QUOTED") quotedCount++;
    }

    console.log(`  ${vendor.name}: quote ${quote.id} | ${quotedCount} quoted lines`);
  }

  console.log("\nDone. Quotes seeded for demo-event-001.");
  await db.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
