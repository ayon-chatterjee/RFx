import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// Vendor simulator: POST creates an InboundMessage as if the vendor sent it.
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
  const threadToken = dispatch?.threadToken ?? `thrd_sim_${vendorId}`;

  const msg = await db.inboundMessage.create({
    data: {
      eventId: id,
      vendorId,
      threadToken,
      from: vendor.contactEmail,
      subject: subject ?? `Re: RFQ ${event.title} – ${threadToken}`,
      body: body.trim(),
      receivedAt: new Date(),
      attributionConfidence: 0.95,
      status: "PROCESSED",
    },
  });

  return NextResponse.json({ id: msg.id, receivedAt: msg.receivedAt });
}
