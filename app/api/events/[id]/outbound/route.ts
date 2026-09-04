import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { vendorId, body, subject } = await req.json() as {
    vendorId: string;
    body: string;
    subject?: string;
  };

  if (!vendorId || !body?.trim()) {
    return NextResponse.json({ error: "vendorId and body required" }, { status: 400 });
  }

  const [event, vendor] = await Promise.all([
    db.rfxEvent.findUnique({ where: { id } }),
    db.vendor.findUnique({ where: { id: vendorId } }),
  ]);

  if (!event || !vendor) {
    return NextResponse.json({ error: "Event or vendor not found" }, { status: 404 });
  }

  const dispatch = await db.dispatch.findFirst({ where: { eventId: id, vendorId } });

  const msg = await db.outboundMessage.create({
    data: {
      eventId: id,
      vendorId,
      threadToken: dispatch?.threadToken ?? null,
      to: vendor.contactEmail,
      subject: subject ?? `Re: RFQ ${event.title}`,
      body: body.trim(),
      sentAt: new Date(),
    },
  });

  return NextResponse.json({ id: msg.id, sentAt: msg.sentAt });
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const msgs = await db.outboundMessage.findMany({
    where: { eventId: id },
    orderBy: { sentAt: "asc" },
    include: { vendor: true },
  });
  return NextResponse.json(msgs);
}
