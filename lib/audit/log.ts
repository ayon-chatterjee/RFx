import { db } from "@/lib/db";

interface LogEntry {
  eventId?: string | null;
  actor: string;
  action: string;
  payload: unknown;
}

export async function log({ eventId, actor, action, payload }: LogEntry) {
  await db.auditEvent.create({
    data: {
      eventId: eventId ?? null,
      actor,
      action,
      payload: JSON.stringify(payload),
    },
  });
}
