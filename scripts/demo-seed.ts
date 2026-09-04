#!/usr/bin/env tsx
/**
 * Seeds the demo event and then runs it through the REAL ingestion pipeline
 * (runIngestion) against the real binary files in fixtures/files/ — real
 * xlsx parsing, real PDF/DOCX text extraction + LLM structuring, real vision
 * on the angled rate-card photo. No JSON-fixture shortcuts.
 *
 * Requires GROQ_API_KEY in .env (the prose/pdf/docx/vision parsers call the
 * LLM). The deterministic xlsx path works without a key.
 *
 * Prerequisite: npm run generate-dataset && npx tsx scripts/generate-fixtures.ts
 *
 * Run: npx tsx scripts/demo-seed.ts
 */
import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";
import { runIngestion } from "../lib/extract/orchestrator";

const db = new PrismaClient();
const EVENT_ID = "demo-event-001";

async function main() {
  const fixtureDir = path.join(process.cwd(), "fixtures");
  const inboxPath = path.join(fixtureDir, "inbox.json");
  if (!fs.existsSync(inboxPath)) {
    throw new Error("fixtures/inbox.json not found. Run: npm run generate-dataset && npx tsx scripts/generate-fixtures.ts");
  }
  const inbox = JSON.parse(fs.readFileSync(inboxPath, "utf8"));
  const { rfxLines, vendors } = inbox;

  const missingBinaries = inbox.messages.flatMap((m: { attachments: Array<{ filename: string; binaryPath?: string }> }) =>
    (m.attachments ?? []).filter(a => !a.binaryPath).map(a => a.filename)
  );
  if (missingBinaries.length > 0) {
    console.warn(`⚠ ${missingBinaries.length} attachment(s) have no binaryPath (fixture-mode JSON will be used instead): ${missingBinaries.join(", ")}`);
    console.warn("  Run: npx tsx scripts/generate-fixtures.ts");
  }

  console.log("Seeding base event, vendors, lines, questionnaire, dispatches...");

  for (const v of vendors) {
    await db.vendor.upsert({
      where: { id: v.id },
      update: {},
      create: {
        id: v.id,
        name: v.name,
        country: v.country,
        currency: v.currency,
        contactEmail: v.email,
        channel: v.id === "v5" ? "PORTAL" : "EMAIL",
        incoterm: v.id === "v4" ? "FOB" : v.id === "v5" ? "CIF" : "EXW",
      },
    });
  }
  console.log(`  ✓ ${vendors.length} vendors`);

  const event = await db.rfxEvent.upsert({
    where: { id: EVENT_ID },
    update: {},
    create: {
      id: EVENT_ID,
      title: "Packaging Materials Q3 2025",
      category: "Packaging",
      status: "ACTIVE",
      buyerId: "buyer-001",
      currency: "INR",
      deliveryLocation: "Mumbai, Maharashtra",
      needByDate: new Date("2025-07-15"),
      evaluationRubric: JSON.stringify({ price: 0.5, quality: 0.2, leadTime: 0.2, compliance: 0.1 }),
    },
  });
  console.log(`  ✓ Event: ${event.title}`);

  for (const line of rfxLines) {
    await db.rfxLine.upsert({
      where: { eventId_lineNo: { eventId: event.id, lineNo: line.lineNo } },
      update: {},
      create: {
        eventId: event.id,
        lineNo: line.lineNo,
        description: line.description,
        uom: line.uom,
        quantity: line.qty,
        hsCode: line.hsCode,
        specAttributes: JSON.stringify(line.specAttributes),
        deliveryLocation: "Mumbai, Maharashtra",
      },
    });
  }
  console.log(`  ✓ ${rfxLines.length} RFx lines`);

  await db.questionnaire.upsert({
    where: { eventId: event.id },
    update: {},
    create: {
      eventId: event.id,
      questions: JSON.stringify([
        { id: "q1", text: "Do you hold ISO 9001:2015 certification?", answerType: "YES_NO", isGate: true, weight: 0.3 },
        { id: "q2", text: "What is your average on-time delivery rate (last 12 months)?", answerType: "PERCENTAGE", isGate: false, weight: 0.2 },
        { id: "q3", text: "Do you hold BIS certification for relevant products?", answerType: "YES_NO", isGate: true, weight: 0.3 },
        { id: "q4", text: "Can you provide a sample within 5 working days?", answerType: "YES_NO", isGate: false, weight: 0.2 },
      ]),
    },
  });
  console.log("  ✓ Questionnaire");

  for (const v of vendors) {
    await db.dispatch.upsert({
      where: { eventId_vendorId: { eventId: event.id, vendorId: v.id } },
      update: {},
      create: {
        eventId: event.id,
        vendorId: v.id,
        threadToken: v.threadToken,
        sentAt: new Date("2025-06-01T09:00:00Z"),
        deliveryStatus: "DELIVERED",
        deadline: new Date("2025-06-10T18:00:00Z"),
        deadlineTimezone: v.country === "CN" ? "Asia/Shanghai" : v.country === "DE" ? "Europe/Berlin" : "Asia/Kolkata",
      },
    });
  }
  console.log("  ✓ Dispatches");

  console.log("\nRunning real ingestion pipeline (this calls the LLM for pdf/docx/vision/prose)...");
  const result = await runIngestion(event.id);

  console.log("\n✅ Ingestion complete:");
  console.log(`  Messages processed:  ${result.messagesProcessed}`);
  console.log(`  Messages skipped:    ${result.messagesSkipped} (already processed)`);
  console.log(`  Artifacts extracted: ${result.artifactsExtracted}`);
  console.log(`  Exceptions created:  ${result.exceptionsCreated}`);
  console.log(`  Quarantined:         ${result.quarantined.length ? result.quarantined.join(", ") : "none"}`);
  console.log(`\nEvent ID: ${event.id}`);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
