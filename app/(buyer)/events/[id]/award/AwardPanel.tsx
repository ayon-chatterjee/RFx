"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle2, Loader2, Trophy, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { cn, fmt, fmtCurrency } from "@/lib/utils";
import type { AwardScenario, AwardStrategy } from "@/lib/award/scenarios";

interface Allocation {
  rfxLineId: string;
  vendorId: string;
  quoteLineId: string;
  reason: string;
  landed_inr: number;
}

interface ExistingDecision {
  id: string;
  rationale: string;
  allocations: Allocation[];
  overridden: boolean;
  overrideReason?: string;
  decidedAt: string;
}

interface Props {
  eventId: string;
  scenarios: AwardScenario[];
  existingDecision: ExistingDecision | null;
  rfxLineCount: number;
}

const STRATEGY_DESC: Record<AwardStrategy, string> = {
  LOWEST_COST: "Award each line to the cheapest vendor. Maximises savings, concentrates supply risk.",
  SPLIT_RISK: "Distribute lines across vendors with no single vendor exceeding 60%. Diversifies risk at a small premium.",
  SINGLE_VENDOR: "Award all lines to one vendor. Simplifies logistics, removes split orders.",
};

export default function AwardPanel({ eventId, scenarios, existingDecision, rfxLineCount }: Props) {
  const [selected, setSelected] = useState<AwardStrategy | null>(null);
  const [overrideNote, setOverrideNote] = useState("");
  const [showOverride, setShowOverride] = useState(false);
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState(existingDecision);
  const [rationaleExpanded, setRationaleExpanded] = useState(false);

  if (scenarios.length === 0 || scenarios.every(s => s.allocations.length === 0)) {
    return (
      <div className="text-center py-16 border-2 border-dashed rounded-lg text-gray-400">
        <Trophy className="h-10 w-10 mx-auto mb-3 text-gray-300" />
        <p className="font-medium">No quoted lines to award</p>
        <p className="text-sm mt-1">Wait for vendor responses to appear in the Compare tab</p>
      </div>
    );
  }

  const cheapest = scenarios.find(s => s.strategy === "LOWEST_COST");
  const worst = Math.max(...scenarios.map(s => s.totalLandedInr).filter(t => t > 0));

  async function award(strategy: AwardStrategy) {
    setLoading(true);
    try {
      const res = await fetch("/api/award", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, strategy, overrideReason: overrideNote || undefined }),
      });
      const data = await res.json() as { rationale: string; decisionId: string };
      const scenario = scenarios.find(s => s.strategy === strategy)!;
      setDecision({
        id: data.decisionId,
        rationale: data.rationale,
        allocations: scenario.allocations.map(a => ({
          rfxLineId: a.rfxLineId,
          vendorId: a.vendorId,
          quoteLineId: a.quoteLineId,
          reason: a.reason,
          landed_inr: a.landedInr,
        })),
        overridden: !!overrideNote,
        overrideReason: overrideNote || undefined,
        decidedAt: new Date().toISOString(),
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Decision already made banner */}
      {decision && (
        <div className="flex items-center gap-3 border border-green-200 bg-green-50 rounded-lg p-4">
          <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
          <div className="flex-1">
            <p className="font-medium text-green-800">Award decision recorded</p>
            <p className="text-sm text-green-700 mt-0.5">
              {new Date(decision.decidedAt).toLocaleDateString("en-IN", {
                dateStyle: "long",
                timeStyle: "short",
              } as Intl.DateTimeFormatOptions)}
              {decision.overridden && " · Includes manual override"}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="border-green-300 text-green-700"
            onClick={() => setDecision(null)}
          >
            Revise
          </Button>
        </div>
      )}

      {/* Scenario cards */}
      {!decision && (
        <>
          <div>
            <h2 className="font-semibold text-gray-800 mb-1">Choose an award strategy</h2>
            <p className="text-sm text-gray-500">
              All costs are deterministically computed — {rfxLineCount} lines, INR landed
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-4">
            {scenarios.map(s => {
              const isSelected = selected === s.strategy;
              const isCheapest = s.strategy === "LOWEST_COST";
              const savings = s.savingsVsWorst;
              const savingsPct = s.savingsPct;

              return (
                <Card
                  key={s.strategy}
                  onClick={() => setSelected(s.strategy)}
                  className={cn(
                    "cursor-pointer transition-all",
                    isSelected ? "border-blue-500 ring-2 ring-blue-200" : "hover:border-gray-300"
                  )}
                >
                  <CardContent className="p-5 flex flex-col gap-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-semibold text-gray-900">{s.label}</p>
                        <p className="text-xs text-gray-500 mt-0.5">{STRATEGY_DESC[s.strategy]}</p>
                      </div>
                      {isSelected && <CheckCircle2 className="h-5 w-5 text-blue-500 shrink-0" />}
                    </div>

                    <div className="pt-2 border-t">
                      <div className="text-2xl font-bold text-gray-900">
                        {fmtCurrency(s.totalLandedInr)}
                      </div>
                      <div className="text-xs text-gray-400 mt-0.5">total landed INR</div>
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant="secondary">{s.vendorCount} vendor{s.vendorCount !== 1 ? "s" : ""}</Badge>
                      <Badge variant="secondary">{s.allocations.length} lines allocated</Badge>
                      {s.unallocatedLines.length > 0 && (
                        <Badge variant="warning">{s.unallocatedLines.length} gaps</Badge>
                      )}
                    </div>

                    {savings > 0 && (
                      <div className="text-xs text-green-600 font-medium">
                        ↓ {fmtCurrency(savings)} ({fmt(savingsPct, 1)}%) vs most expensive
                      </div>
                    )}
                    {savings === 0 && s.totalLandedInr === worst && (
                      <div className="text-xs text-gray-400">Highest-cost option</div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Override note */}
          <div>
            <button
              className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700"
              onClick={() => setShowOverride(v => !v)}
            >
              {showOverride ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              Add override justification (optional)
            </button>
            {showOverride && (
              <Textarea
                placeholder="Reason for overriding the recommended strategy…"
                value={overrideNote}
                onChange={e => setOverrideNote(e.target.value)}
                className="mt-2 h-20 text-sm"
              />
            )}
            {overrideNote && (
              <div className="flex items-center gap-1.5 mt-1 text-xs text-amber-600">
                <AlertTriangle className="h-3 w-3" />
                Override will be recorded in the audit log
              </div>
            )}
          </div>

          <Button
            size="lg"
            disabled={!selected || loading}
            onClick={() => selected && award(selected)}
            className="self-start"
          >
            {loading ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Recording award…</>
            ) : (
              <><Trophy className="h-4 w-4 mr-2" />Record award decision</>
            )}
          </Button>
        </>
      )}

      {/* Rationale */}
      {decision && (
        <div className="border rounded-lg bg-white p-5">
          <button
            className="flex items-center justify-between w-full text-left"
            onClick={() => setRationaleExpanded(v => !v)}
          >
            <span className="font-semibold text-gray-800">Award rationale</span>
            {rationaleExpanded ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
          </button>
          {rationaleExpanded && (
            <pre className="mt-4 text-xs text-gray-700 whitespace-pre-wrap font-mono leading-relaxed bg-gray-50 rounded p-4">
              {decision.rationale}
            </pre>
          )}
        </div>
      )}

      {/* Allocation table */}
      {decision && decision.allocations.length > 0 && (
        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b">
                <th className="text-left px-3 py-2.5 font-medium text-gray-600">Line</th>
                <th className="text-left px-3 py-2.5 font-medium text-gray-600">Vendor</th>
                <th className="text-right px-3 py-2.5 font-medium text-gray-600">Landed INR</th>
                <th className="text-left px-3 py-2.5 font-medium text-gray-600 hidden md:table-cell">Reason</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const allocMap: Record<string, Allocation> = {};
                for (const a of decision.allocations) allocMap[a.rfxLineId] = a;
                const sorted = Object.values(allocMap).sort((a, b) => {
                  const la = scenarios.flatMap(s => s.allocations).find(x => x.rfxLineId === a.rfxLineId);
                  const lb = scenarios.flatMap(s => s.allocations).find(x => x.rfxLineId === b.rfxLineId);
                  return (la?.lineNo ?? 0) - (lb?.lineNo ?? 0);
                });
                return sorted.map((a, i) => {
                  const lineInfo = scenarios.flatMap(s => s.allocations).find(x => x.rfxLineId === a.rfxLineId);
                  return (
                    <tr key={a.rfxLineId} className={`border-b last:border-0 ${i % 2 === 0 ? "bg-white" : "bg-gray-50/40"}`}>
                      <td className="px-3 py-2 font-mono text-xs text-gray-500">{lineInfo?.lineNo ?? "—"}</td>
                      <td className="px-3 py-2 font-medium">{lineInfo?.vendorName ?? a.vendorId.slice(0, 8)}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtCurrency(a.landed_inr)}</td>
                      <td className="px-3 py-2 text-xs text-gray-500 hidden md:table-cell">{a.reason}</td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
