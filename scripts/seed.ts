#!/usr/bin/env tsx
/**
 * Seeds the database with one fully-populated demo RFx event.
 * Run: npx tsx scripts/seed.ts
 */

import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";

const db = new PrismaClient();

async function main() {
  const fixtureDir = path.join(process.cwd(), "fixtures");
  const inbox = JSON.parse(fs.readFileSync(path.join(fixtureDir, "inbox.json"), "utf8"));
  const { rfxLines, vendors, messages } = inbox;

  console.log("Seeding database...");

  // Upsert vendors
  const vendorMap: Record<string, string> = {};
  for (const v of vendors) {
    const vendor = await db.vendor.upsert({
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
    vendorMap[v.id] = vendor.id;
    console.log(`  ✓ Vendor: ${vendor.name}`);
  }

  // Create RFx event
  const event = await db.rfxEvent.upsert({
    where: { id: "demo-event-001" },
    update: {},
    create: {
      id: "demo-event-001",
      title: "Packaging Materials Q3 2025",
      category: "Packaging",
      status: "ACTIVE",
      buyerId: "buyer-001",
      currency: "INR",
      deliveryLocation: "Mumbai, Maharashtra",
      needByDate: new Date("2025-07-15"),
      evaluationRubric: JSON.stringify({
        price: 0.5,
        quality: 0.2,
        leadTime: 0.2,
        compliance: 0.1,
      }),
    },
  });
  console.log(`  ✓ Event: ${event.title}`);

  // Create RFx lines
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

  // Create questionnaire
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

  // Create dispatches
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

  // Create inbound messages from fixtures
  for (const msg of messages) {
    const vendorId = vendors.find((v: typeof vendors[0]) => v.email === msg.from)?.id ?? null;
    const inbound = await db.inboundMessage.upsert({
      where: { id: msg.id },
      update: {},
      create: {
        id: msg.id,
        eventId: event.id,
        vendorId,
        threadToken: msg.threadToken,
        from: msg.from,
        subject: msg.subject,
        body: msg.body,
        receivedAt: new Date(msg.receivedAt),
        attributionConfidence: vendorId ? 0.98 : 0.5,
        status: msg.tags?.includes("injection_attempt") ? "QUARANTINED" : "PROCESSED",
        supersedesId: msg.id === "msg_v1_02" ? "msg_v1_01" : null,
      },
    });

    // Create artifacts for attachments
    for (const att of msg.attachments ?? []) {
      const storagePath = path.join("storage", "fixtures", `${msg.id}_${att.filename}`);
      const sha = Buffer.from(`${msg.id}:${att.filename}`).toString("hex").slice(0, 64);
      await db.artifact.upsert({
        where: { sha256: sha },
        update: {},
        create: {
          messageId: inbound.id,
          filename: att.filename,
          mimeType: att.mimeType,
          sha256: sha,
          classifiedAs: classifyMime(att.mimeType),
          storagePath,
        },
      });
    }
  }
  console.log("  ✓ Inbound messages and artifacts");

  // Seed audit log entry
  await db.auditEvent.create({
    data: {
      eventId: event.id,
      actor: "system/seed",
      action: "SEED",
      payload: JSON.stringify({ note: "Demo event seeded from fixtures" }),
    },
  });

  console.log("\n✅ Seed complete. Event ID:", event.id);
}

function classifyMime(mime: string): string {
  if (mime.includes("excel") || mime.includes("spreadsheetml")) return "EXCEL";
  if (mime === "application/pdf") return "PDF";
  if (mime.includes("wordprocessingml") || mime.includes("msword")) return "WORD";
  if (mime.startsWith("image/")) return "IMAGE";
  return "PROSE";
}

main().catch(e => {
  console.error(e);
  process.exit(1);
}).finally(() => db.$disconnect());
