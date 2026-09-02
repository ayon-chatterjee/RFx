import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { planQuery } from "@/lib/analyst/planner";
import { executeQuery } from "@/lib/analyst/executor";
import { narrate } from "@/lib/analyst/narrator";
import { log } from "@/lib/audit/log";

export async function POST(req: NextRequest) {
  const { eventId, question } = await req.json() as { eventId: string; question: string };

  if (!eventId || !question?.trim()) {
    return NextResponse.json({ error: "eventId and question required" }, { status: 400 });
  }

  const event = await db.rfxEvent.findUnique({ where: { id: eventId } });
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  // 1. Plan — deterministic, pattern-matched
  const structuredQuery = planQuery(question);

  // 2. Execute — deterministic TypeScript, no LLM arithmetic
  const result = await executeQuery(eventId, structuredQuery);

  // 3. Narrate — deterministic template
  const narrative = narrate(result);

  // 4. Persist analysis
  const analysis = await db.analysis.create({
    data: {
      eventId,
      question,
      structuredQuery: JSON.stringify(structuredQuery),
      result: JSON.stringify(result),
      modelVersion: "deterministic-v1",
      promptVersion: "v1",
    },
  });

  await log({
    eventId,
    actor: "buyer",
    action: "analyst.query",
    payload: { question, queryType: structuredQuery.type, analysisId: analysis.id },
  });

  return NextResponse.json({ narrative, result, structuredQuery, analysisId: analysis.id });
}
