import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { log } from "@/lib/audit/log";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await req.json();
  const { status, resolutionNote, resolvedBy } = body as {
    status: "ACCEPTED" | "DISMISSED";
    resolutionNote?: string;
    resolvedBy?: string;
  };

  if (!["ACCEPTED", "DISMISSED"].includes(status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }

  const exception = await db.exception.findUnique({ where: { id } });
  if (!exception) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (exception.status !== "OPEN") {
    return NextResponse.json({ error: "Already resolved" }, { status: 409 });
  }

  const updated = await db.exception.update({
    where: { id },
    data: {
      status,
      resolutionNote: resolutionNote ?? null,
      resolvedBy: resolvedBy ?? "buyer",
      resolvedAt: new Date(),
    },
  });

  await log({
    eventId: exception.eventId,
    actor: resolvedBy ?? "buyer",
    action: `exception.${status.toLowerCase()}`,
    payload: { exceptionId: id, type: exception.type, resolutionNote },
  });

  return NextResponse.json({ ok: true, exception: updated });
}
