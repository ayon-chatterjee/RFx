import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Package, ShieldCheck } from "lucide-react";
import LineDetail from "./LineDetail";
import type { RfxLineData } from "./LineDetail";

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

  // Summary stats
  const gateItems   = lines.filter(l => l.isGateItem).length;
  const sampleLines = lines.filter(l => l.sampleRequired).length;
  const noSubLines  = lines.filter(l => !l.substitutionAllowed).length;
  const totalWeight = lines.reduce((s, l) => s + (l.evaluationWeight ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      {/* Event header */}
      <section className="bg-white border rounded-xl p-5">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="font-semibold text-gray-800">Event details</h2>
            <p className="text-sm text-gray-400 mt-0.5">{event.category} · {event.deliveryLocation}</p>
          </div>
          <Badge variant={event.status === "ACTIVE" ? "success" : "secondary"} className="shrink-0">
            {event.status}
          </Badge>
        </div>

        <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <dt className="text-[11px] text-gray-400 uppercase tracking-wide">Event currency</dt>
            <dd className="font-medium mt-0.5">{event.currency}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-gray-400 uppercase tracking-wide">Need-by date</dt>
            <dd className="font-medium mt-0.5">
              {event.needByDate.toLocaleDateString("en-IN", { dateStyle: "long" })}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-gray-400 uppercase tracking-wide">Delivery</dt>
            <dd className="font-medium mt-0.5">{event.deliveryLocation}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-gray-400 uppercase tracking-wide">Version</dt>
            <dd className="font-medium mt-0.5">v{event.version}</dd>
          </div>
        </dl>

        {Object.keys(rubric).length > 0 && (
          <div className="mt-4 pt-4 border-t flex flex-wrap gap-2">
            <span className="text-xs text-gray-400 self-center">Rubric:</span>
            {Object.entries(rubric).map(([k, v]) => (
              <Badge key={k} variant="secondary" className="text-xs font-normal">
                {k}: <span className="font-semibold ml-1">{String(v)}</span>
              </Badge>
            ))}
          </div>
        )}
      </section>

      {/* Line items */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="font-semibold text-gray-800">
              Line items
              <span className="text-gray-400 font-normal ml-2 text-sm">({lines.length})</span>
            </h2>
          </div>
          {/* Summary pills */}
          <div className="flex items-center gap-2 text-xs flex-wrap justify-end">
            {gateItems > 0 && (
              <span className="flex items-center gap-1 border border-amber-200 bg-amber-50 text-amber-700 rounded-full px-2.5 py-1">
                <AlertTriangle className="h-3 w-3" /> {gateItems} gate
              </span>
            )}
            {sampleLines > 0 && (
              <span className="flex items-center gap-1 border rounded-full px-2.5 py-1 text-gray-600">
                <Package className="h-3 w-3" /> {sampleLines} sample req.
              </span>
            )}
            {noSubLines > 0 && (
              <span className="flex items-center gap-1 border rounded-full px-2.5 py-1 text-gray-600">
                <ShieldCheck className="h-3 w-3" /> {noSubLines} no sub.
              </span>
            )}
            {totalWeight > 0 && (
              <span className="text-gray-400">
                Σ weight {totalWeight}%
              </span>
            )}
          </div>
        </div>

        {lines.length === 0 ? (
          <div className="text-center py-12 border-2 border-dashed rounded-xl">
            <Package className="h-10 w-10 text-gray-300 mx-auto mb-2" />
            <p className="text-gray-400">No lines yet</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {lines.map(line => (
              <LineDetail
                key={line.id}
                line={{
                  id:               line.id,
                  lineNo:           line.lineNo,
                  description:      line.description,
                  quantity:         line.quantity,
                  uom:              line.uom,
                  hsCode:           line.hsCode ?? null,
                  weightPerUnit:    line.weightPerUnit ?? null,
                  deliveryLocation: line.deliveryLocation ?? null,
                  buyerPartNo:      line.buyerPartNo ?? null,
                  mfgPartNo:        line.mfgPartNo ?? null,
                  drawingRef:       line.drawingRef ?? null,
                  dimensions:       line.dimensions ?? null,
                  material:         line.material ?? null,
                  standards:        line.standards,
                  certifications:   line.certifications,
                  color:            line.color ?? null,
                  brandPreference:  line.brandPreference,
                  approvedBrands:   line.approvedBrands,
                  moq:              line.moq ?? null,
                  packUom:          line.packUom ?? null,
                  targetPrice:      line.targetPrice ?? null,
                  targetCurrency:   line.targetCurrency ?? null,
                  priceValidityDays: line.priceValidityDays ?? null,
                  sampleRequired:   line.sampleRequired,
                  substitutionAllowed: line.substitutionAllowed,
                  isGateItem:       line.isGateItem,
                  evaluationWeight: line.evaluationWeight ?? null,
                } satisfies RfxLineData}
              />
            ))}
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
              <div key={q.id} className="flex items-start gap-3 border rounded-xl px-4 py-3 bg-white">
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
