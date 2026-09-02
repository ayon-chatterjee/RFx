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
  };

  if (!body.title?.trim() || !body.category?.trim() || !body.deliveryLocation?.trim() || !body.needByDate) {
    return NextResponse.json({ error: "title, category, deliveryLocation, needByDate required" }, { status: 400 });
  }

  const needByDate = new Date(body.needByDate);
  if (isNaN(needByDate.getTime())) {
    return NextResponse.json({ error: "Invalid needByDate" }, { status: 400 });
  }

  const event = await db.rfxEvent.create({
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

  await log({
    eventId: event.id,
    actor: "buyer",
    action: "event.created",
    payload: { title: event.title, category: event.category },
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
