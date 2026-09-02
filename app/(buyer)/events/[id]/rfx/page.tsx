import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Package } from "lucide-react";

export default async function RfxPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [event, lines, questionnaire] = await Promise.all([
    db.rfxEvent.findUnique({ where: { id } }),
    db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } }),
    db.questionnaire.findUnique({ where: { eventId: id } }),
  ]);

  if (!event) notFound();

  let questions: Array<{ id: string; text: string; answerType: string; isGate: boolean; weight: number }> = [];
  try { questions = JSON.parse(questionnaire?.questions ?? "[]"); } catch {}

  const rubric = (() => { try { return JSON.parse(event.evaluationRubric); } catch { return {}; } })();

  return (
    <div className="flex flex-col gap-6">
      {/* Event details */}
      <section className="bg-white border rounded-lg p-5">
        <h2 className="font-semibold text-gray-800 mb-3">Event details</h2>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <dt className="text-gray-500">Category</dt>
            <dd className="font-medium mt-0.5">{event.category}</dd>
          </div>
          <div>
            <dt className="text-gray-500">Currency</dt>
            <dd className="font-medium mt-0.5">{event.currency}</dd>
          </div>
          <div>
            <dt className="text-gray-500">Delivery location</dt>
            <dd className="font-medium mt-0.5">{event.deliveryLocation}</dd>
          </div>
          <div>
            <dt className="text-gray-500">Need-by date</dt>
            <dd className="font-medium mt-0.5">{event.needByDate.toLocaleDateString("en-IN")}</dd>
          </div>
        </dl>
        {Object.keys(rubric).length > 0 && (
          <div className="mt-4 pt-4 border-t">
            <dt className="text-gray-500 text-sm mb-2">Evaluation rubric</dt>
            <div className="flex flex-wrap gap-2">
              {Object.entries(rubric).map(([k, v]) => (
                <Badge key={k} variant="secondary" className="text-xs font-normal">
                  {k}: <span className="font-semibold ml-1">{String(v)}</span>
                </Badge>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Lines table */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-800">
            Line items
            <span className="text-gray-400 font-normal ml-2 text-sm">({lines.length})</span>
          </h2>
        </div>
        {lines.length === 0 ? (
          <div className="text-center py-12 border-2 border-dashed rounded-lg">
            <Package className="h-10 w-10 text-gray-300 mx-auto mb-2" />
            <p className="text-gray-400">No lines yet</p>
          </div>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="text-left px-3 py-2.5 font-medium text-gray-600 w-8">#</th>
                  <th className="text-left px-3 py-2.5 font-medium text-gray-600">Description</th>
                  <th className="text-right px-3 py-2.5 font-medium text-gray-600">Qty</th>
                  <th className="text-left px-3 py-2.5 font-medium text-gray-600">UoM</th>
                  <th className="text-left px-3 py-2.5 font-medium text-gray-600">HS Code</th>
                  <th className="text-right px-3 py-2.5 font-medium text-gray-600">Pack size</th>
                  <th className="text-right px-3 py-2.5 font-medium text-gray-600">Weight/unit</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, i) => {
                  const spec = (() => { try { return JSON.parse(line.specAttributes); } catch { return {}; } })();
                  return (
                    <tr key={line.id} className={`border-b last:border-0 ${i % 2 === 0 ? "bg-white" : "bg-gray-50/40"}`}>
                      <td className="px-3 py-2 text-gray-400 font-mono text-xs">{line.lineNo}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-gray-900">{line.description}</div>
                        {Object.keys(spec).length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {Object.entries(spec).map(([k, v]) => (
                              <span key={k} className="text-xs text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-sm">
                        {line.quantity.toLocaleString("en-IN")}
                      </td>
                      <td className="px-3 py-2 text-gray-600">{line.uom}</td>
                      <td className="px-3 py-2 font-mono text-xs text-gray-500">{line.hsCode ?? "—"}</td>
                      <td className="px-3 py-2 text-right text-xs text-gray-500 font-mono">
                        {line.packSize != null ? line.packSize.toLocaleString("en-IN") : "—"}
                      </td>
                      <td className="px-3 py-2 text-right text-xs text-gray-500 font-mono">
                        {line.weightPerUnit != null ? `${line.weightPerUnit} kg` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Questionnaire */}
      {questions.length > 0 && (
        <section>
          <h2 className="font-semibold text-gray-800 mb-3">
            Questionnaire
            <span className="text-gray-400 font-normal ml-2 text-sm">({questions.length} questions)</span>
          </h2>
          <div className="flex flex-col gap-2">
            {questions.map((q, i) => (
              <div key={q.id} className="flex items-start gap-3 border rounded-lg px-4 py-3 bg-white">
                <span className="text-xs font-mono text-gray-400 mt-0.5 w-5 shrink-0">{i + 1}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-900">{q.text}</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-xs text-gray-400">{q.answerType}</span>
                    {q.isGate && <Badge variant="error" className="text-xs">Gate</Badge>}
                    {q.weight > 0 && (
                      <span className="text-xs text-gray-400">weight {q.weight}</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
