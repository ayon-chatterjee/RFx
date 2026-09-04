import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { log } from "@/lib/audit/log";

export async function POST(req: NextRequest) {
  const body = await req.json() as {
    title: string;
    category: string;
    deliveryLocation: string;
    needByDate: string;
    currency?: string;
    // Optional — the buyer's (possibly AI-drafted, buyer-edited) line items
    // and questionnaire, saved atomically with the event when provided.
    lines?: Array<{ description: string; quantity: number; uom: string; hsCode?: string | null }>;
    questions?: Array<{ text: string; answerType: string; isGate: boolean }>;
  };

  if (!body.title?.trim() || !body.category?.trim() || !body.deliveryLocation?.trim() || !body.needByDate) {
    return NextResponse.json({ error: "title, category, deliveryLocation, needByDate required" }, { status: 400 });
  }

  const needByDate = new Date(body.needByDate);
  if (isNaN(needByDate.getTime())) {
    return NextResponse.json({ error: "Invalid needByDate" }, { status: 400 });
  }

  const validLines = (body.lines ?? []).filter(l => l.description?.trim() && l.uom?.trim() && l.quantity > 0);
  const validQuestions = (body.questions ?? []).filter(q => q.text?.trim());

  const event = await db.$transaction(async tx => {
    const created = await tx.rfxEvent.create({
      data: {
        title: body.title.trim(),
        category: body.category.trim(),
        deliveryLocation: body.deliveryLocation.trim(),
        needByDate,
        currency: body.currency ?? "INR",
        buyerId: "buyer-1", // single-buyer prototype
        status: "DRAFT",
      },
    });

    if (validLines.length > 0) {
      await tx.rfxLine.createMany({
        data: validLines.map((l, i) => ({
          eventId: created.id,
          lineNo: i + 1,
          description: l.description.trim(),
          quantity: l.quantity,
          uom: l.uom.trim().toUpperCase(),
          hsCode: l.hsCode?.trim() || null,
          deliveryLocation: body.deliveryLocation.trim(),
        })),
      });
    }

    if (validQuestions.length > 0) {
      await tx.questionnaire.create({
        data: {
          eventId: created.id,
          questions: JSON.stringify(
            validQuestions.map((q, i) => ({
              id: `q${i + 1}`,
              text: q.text.trim(),
              answerType: q.answerType || "TEXT",
              isGate: !!q.isGate,
              weight: q.isGate ? 0.3 : 0.15,
            }))
          ),
        },
      });
    }

    return created;
  });

  await log({
    eventId: event.id,
    actor: "buyer",
    action: "event.created",
    payload: { title: event.title, category: event.category, aiDraftedLines: validLines.length, aiDraftedQuestions: validQuestions.length },
  });

  return NextResponse.json({ id: event.id }, { status: 201 });
}

export async function GET() {
  const events = await db.rfxEvent.findMany({
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { lines: true, quotes: true, exceptions: true } } },
  });
  return NextResponse.json(events);
}
