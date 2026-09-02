import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { narrate } from "@/lib/analyst/narrator";
import AnalystChat from "./AnalystChat";

export default async function AnalystPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const analyses = await db.analysis.findMany({
    where: { eventId: id },
    orderBy: { createdAt: "asc" },
    take: 20,
  });

  const history = analyses.map(a => {
    let narrative = a.result;
    try {
      const result = JSON.parse(a.result) as Record<string, unknown>;
      narrative = narrate(result);
    } catch {}
    return {
      id: a.id,
      question: a.question,
      narrative,
      createdAt: a.createdAt.toISOString(),
    };
  });

  return <AnalystChat eventId={id} history={history} />;
}
