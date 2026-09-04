import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import GmailInbox from "./GmailInbox";
import type { ThreadMessage } from "./InboxThread";

export default async function InboxPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const [inbound, outbound, dispatches] = await Promise.all([
    db.inboundMessage.findMany({
      where: { eventId: id },
      orderBy: { receivedAt: "asc" },
      include: {
        vendor: true,
        artifacts: true,
        supersedes:   { select: { subject: true } },
        supersededBy: { select: { id: true } },
      },
    }),
    db.outboundMessage.findMany({
      where: { eventId: id },
      orderBy: { sentAt: "asc" },
      include: { vendor: true },
    }),
    db.dispatch.findMany({
      where: { eventId: id },
      include: { vendor: true },
    }),
  ]);

  // Group messages by vendorId
  const threadsByVendor = new Map<
    string,
    { vendor: NonNullable<(typeof inbound)[0]["vendor"]>; messages: ThreadMessage[] }
  >();

  // Seed with all dispatched vendors (even those with no messages yet)
  for (const d of dispatches) {
    if (!threadsByVendor.has(d.vendorId)) {
      threadsByVendor.set(d.vendorId, { vendor: d.vendor, messages: [] });
    }
  }

  // Add inbound messages
  for (const msg of inbound) {
    if (!msg.vendorId || !msg.vendor) continue;
    if (!threadsByVendor.has(msg.vendorId)) {
      threadsByVendor.set(msg.vendorId, { vendor: msg.vendor, messages: [] });
    }
    threadsByVendor.get(msg.vendorId)!.messages.push({
      id:                    msg.id,
      direction:             "inbound",
      subject:               msg.subject,
      from:                  msg.from,
      body:                  msg.body,
      timestamp:             msg.receivedAt.toISOString(),
      status:                msg.status,
      attributionConfidence: msg.attributionConfidence ?? null,
      supersedesSubject:     msg.supersedes?.subject ?? null,
      supersededBy:          msg.supersededBy.length > 0,
      artifacts: msg.artifacts.map(a => ({
        id:           a.id,
        filename:     a.filename,
        mimeType:     a.mimeType,
        classifiedAs: a.classifiedAs ?? null,
      })),
    });
  }

  // Add outbound messages
  for (const msg of outbound) {
    if (!msg.vendorId) continue;
    if (!threadsByVendor.has(msg.vendorId)) continue;
    threadsByVendor.get(msg.vendorId)!.messages.push({
      id:        msg.id,
      direction: "outbound",
      subject:   msg.subject,
      from:      "procurement@aerchain.com",
      body:      msg.body,
      timestamp: msg.sentAt.toISOString(),
      artifacts: [],
    });
  }

  // Sort threads by most recent message (threads with messages first)
  const threads = [...threadsByVendor.values()].sort((a, b) => {
    const lastA = a.messages.length > 0
      ? Math.max(...a.messages.map(m => new Date(m.timestamp).getTime()))
      : 0;
    const lastB = b.messages.length > 0
      ? Math.max(...b.messages.map(m => new Date(m.timestamp).getTime()))
      : 0;
    return lastB - lastA;
  });

  const vendors = dispatches.map(d => ({
    id:           d.vendor.id,
    name:         d.vendor.name,
    contactEmail: d.vendor.contactEmail,
  }));

  return (
    <GmailInbox
      threads={threads}
      vendors={vendors}
      eventId={id}
    />
  );
}
