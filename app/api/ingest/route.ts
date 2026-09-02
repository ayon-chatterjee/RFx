import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { log } from "@/lib/audit/log";
import { readInbox } from "@/lib/mail/mock";
import crypto from "crypto";

export async function POST(req: NextRequest) {
  const { eventId } = await req.json() as { eventId: string };
  if (!eventId) return NextResponse.json({ error: "eventId required" }, { status: 400 });

  const event = await db.rfxEvent.findUnique({
    where: { id: eventId },
    include: { dispatches: { include: { vendor: true } } },
  });
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const useMock = process.env.MOCK_MAIL === "true";
  if (!useMock) {
    return NextResponse.json({ error: "Only MOCK_MAIL=true supported in prototype" }, { status: 501 });
  }

  const messages = readInbox();
  const threadTokens = new Map(event.dispatches.map(d => [d.threadToken, d]));
  const vendorByEmail = new Map(event.dispatches.map(d => [d.vendor.contactEmail.toLowerCase(), d]));

  let ingested = 0;
  let skipped = 0;

  for (const msg of messages) {
    // Find matching dispatch
    const dispatch = msg.threadToken
      ? threadTokens.get(msg.threadToken)
      : vendorByEmail.get(msg.from.toLowerCase());

    if (!dispatch) { skipped++; continue; }

    // Idempotency: hash the message body
    const hash = crypto.createHash("sha256").update(msg.body).digest("hex");

    const existing = await db.inboundMessage.findFirst({
      where: { eventId, from: msg.from, subject: msg.subject },
    });
    if (existing) { skipped++; continue; }

    await db.inboundMessage.create({
      data: {
        eventId,
        vendorId: dispatch.vendorId,
        threadToken: msg.threadToken ?? null,
        from: msg.from,
        subject: msg.subject,
        body: msg.body,
        receivedAt: msg.receivedAt ? new Date(msg.receivedAt) : new Date(),
        status: "PENDING",
        attributionConfidence: msg.threadToken ? 1.0 : 0.85,
      },
    });
    ingested++;
  }

  await log({
    eventId,
    actor: "system",
    action: "ingest.run",
    payload: { ingested, skipped, source: "mock" },
  });

  return NextResponse.json({ ok: true, ingested, skipped });
}
