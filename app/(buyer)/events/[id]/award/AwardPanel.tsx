"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  CheckCircle2, Loader2, Trophy, AlertTriangle, ChevronDown, ChevronUp,
  TrendingDown, Star, Scale, Users, Clock, Shield, BarChart3, ClipboardCheck,
  XCircle, HelpCircle, Download,
} from "lucide-react";
import { cn, fmt, fmtCurrency } from "@/lib/utils";
import type { AwardScenario, AwardStrategy } from "@/lib/award/scenarios";

interface Allocation {
  rfxLineId:  string;
  vendorId:   string;
  quoteLineId: string;
  reason:     string;
  landedInr:  number;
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
  gatedScenarios: AwardScenario[];
  vendorGateStatus: Record<string, boolean | null>;
  vendorNameById: Record<string, string>;
  existingDecision: ExistingDecision | null;
  rfxLineCount: number;
  rfxLineMap: Record<string, { lineNo: number; description: string }>;
}

const STRATEGY_ICON: Record<AwardStrategy, React.ReactNode> = {
  LOWEST_COST: <TrendingDown className="h-5 w-5 text-green-600" />,
  MOST_VALUE:  <Star className="h-5 w-5 text-purple-600" />,
  BEST_VALUE:  <Scale className="h-5 w-5 text-blue-600" />,
};

const STRATEGY_COLOR: Record<AwardStrategy, string> = {
  LOWEST_COST: "border-green-200 bg-green-50/30",
  MOST_VALUE:  "border-purple-200 bg-purple-50/30",
  BEST_VALUE:  "border-blue-200 bg-blue-50/30",
};

const STRATEGY_SELECTED: Record<AwardStrategy, string> = {
  LOWEST_COST: "border-green-500 ring-2 ring-green-200",
  MOST_VALUE:  "border-purple-500 ring-2 ring-purple-200",
  BEST_VALUE:  "border-blue-500 ring-2 ring-blue-200",
};

const GATE_LABEL: Record<string, string> = { PASS: "Cleared questionnaire", FAIL: "Failed questionnaire", REVIEW: "Needs review" };

export default function AwardPanel({ eventId, scenarios, gatedScenarios, vendorGateStatus, vendorNameById, existingDecision, rfxLineCount, rfxLineMap }: Props) {
  const [selected, setSelected]         = useState<AwardStrategy | null>(null);
  const [expanded, setExpanded]         = useState<AwardStrategy | null>(null);
  const [overrideNote, setOverrideNote] = useState("");
  const [showOverride, setShowOverride] = useState(false);
  const [loading, setLoading]           = useState(false);
  const [decision, setDecision]         = useState(existingDecision);
  const [rationaleOpen, setRationaleOpen] = useState(false);
  const [gateFilterOn, setGateFilterOn] = useState(false);

  const activeScenarios = gateFilterOn ? gatedScenarios : scenarios;
  const eligibleVendorIds = Object.entries(vendorGateStatus).filter(([, g]) => g === true).map(([id]) => id);

  if (scenarios.length === 0 || scenarios.every(s => s.allocations.length === 0)) {
    return (
      <div className="text-center py-16 border-2 border-dashed rounded-lg text-gray-400">
        <Trophy className="h-10 w-10 mx-auto mb-3 text-gray-300" />
        <p className="font-medium">No quoted lines to award</p>
        <p className="text-sm mt-1">Wait for vendor responses to appear in the Compare tab</p>
      </div>
    );
  }

  const worst = Math.max(...activeScenarios.map(s => s.totalLandedInr).filter(t => t > 0));

  async function award(strategy: AwardStrategy) {
    setLoading(true);
    try {
      const res  = await fetch("/api/award", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId,
          strategy,
          overrideReason: overrideNote || undefined,
          eligibleVendorIds: gateFilterOn ? eligibleVendorIds : undefined,
        }),
      });
      const data = await res.json() as { rationale: string; decisionId: string };
      const scenario = activeScenarios.find(s => s.strategy === strategy)!;
      setDecision({
        id: data.decisionId,
        rationale: data.rationale,
        allocations: scenario.allocations.map(a => ({
          rfxLineId:   a.rfxLineId,
          vendorId:    a.vendorId,
          quoteLineId: a.quoteLineId,
          reason:      a.reason,
          landedInr:   a.landedInr,
        })),
        overridden:   !!overrideNote,
        overrideReason: overrideNote || undefined,
        decidedAt:    new Date().toISOString(),
      });
    } finally {
      setLoading(false);
    }
  }

  function toggleBreakdown(strategy: AwardStrategy) {
    setExpanded(v => v === strategy ? null : strategy);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Existing decision banner */}
      {decision && (
        <div className="flex items-center gap-3 border border-green-200 bg-green-50 rounded-lg p-4">
          <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
          <div className="flex-1">
            <p className="font-medium text-green-800">Award decision recorded</p>
            <p className="text-sm text-green-700 mt-0.5">
              {new Date(decision.decidedAt).toLocaleString("en-IN", { dateStyle: "long", timeStyle: "short" } as Intl.DateTimeFormatOptions)}
              {decision.overridden && " · Includes manual override"}
            </p>
          </div>
          <a
            href={`/api/events/${eventId}/award-export`}
            className="flex items-center gap-1.5 text-sm border border-green-300 text-green-700 rounded-md px-3 py-1.5 bg-white hover:bg-green-50 transition-colors"
          >
            <Download className="h-3.5 w-3.5" /> Export XLSX
          </a>
          <Button variant="outline" size="sm" className="border-green-300 text-green-700" onClick={() => setDecision(null)}>
            Revise
          </Button>
        </div>
      )}

      {!decision && (
        <>
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="font-semibold text-gray-800 mb-1">Choose an award strategy</h2>
              <p className="text-sm text-gray-500">
                {rfxLineCount} lines · all costs deterministically computed in INR landed
              </p>
            </div>

            {/* Questionnaire gate toggle — "cheapest per line, only among vendors who cleared the questionnaire" */}
            <label className={cn(
              "flex items-center gap-2.5 border rounded-lg px-3.5 py-2.5 cursor-pointer transition-colors select-none",
              gateFilterOn ? "border-blue-300 bg-blue-50" : "border-gray-200 bg-white hover:border-gray-300"
            )}>
              <input
                type="checkbox"
                checked={gateFilterOn}
                onChange={e => setGateFilterOn(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              <ClipboardCheck className={cn("h-4 w-4 shrink-0", gateFilterOn ? "text-blue-600" : "text-gray-400")} />
              <span className={cn("text-sm font-medium", gateFilterOn ? "text-blue-800" : "text-gray-600")}>
                Only vendors who cleared the questionnaire
              </span>
            </label>
          </div>

          {/* Vendor gate status */}
          <div className="flex flex-wrap gap-2 -mt-2">
            {Object.entries(vendorGateStatus).map(([vendorId, gate]) => {
              const label = gate === true ? "PASS" : gate === false ? "FAIL" : "REVIEW";
              const Icon = gate === true ? CheckCircle2 : gate === false ? XCircle : HelpCircle;
              const color = gate === true ? "text-green-600 border-green-200 bg-green-50" : gate === false ? "text-red-600 border-red-200 bg-red-50" : "text-amber-600 border-amber-200 bg-amber-50";
              const excluded = gateFilterOn && gate !== true;
              return (
                <span
                  key={vendorId}
                  title={GATE_LABEL[label]}
                  className={cn(
                    "flex items-center gap-1.5 text-xs border rounded-full px-2.5 py-1",
                    color,
                    excluded && "opacity-40 line-through"
                  )}
                >
                  <Icon className="h-3 w-3" />
                  {vendorNameById[vendorId] ?? vendorId}
                  <span className="font-mono text-[10px] opacity-70">{label}</span>
                </span>
              );
            })}
          </div>

          {gateFilterOn && eligibleVendorIds.length === 0 && (
            <div className="flex items-center gap-2 text-sm text-amber-700 border border-amber-200 bg-amber-50 rounded-lg px-3.5 py-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              No vendor has cleared the questionnaire yet — every scenario below is empty.
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-4">
            {activeScenarios.map(s => {
              const isSelected  = selected === s.strategy;
              const isExpanded  = expanded === s.strategy;
              const savings     = s.savingsVsWorst;
              const isWorst     = s.totalLandedInr === worst && savings === 0;
              const vendorNames = [...new Set(s.allocations.map(a => a.vendorName))];

              return (
                <div key={s.strategy} className="flex flex-col gap-0">
                  <Card
                    onClick={() => { setSelected(s.strategy); }}
                    className={cn(
                      "cursor-pointer transition-all",
                      isSelected ? STRATEGY_SELECTED[s.strategy] : STRATEGY_COLOR[s.strategy],
                      "hover:shadow-sm"
                    )}
                  >
                    <CardContent className="p-5 flex flex-col gap-3">
                      <div className="flex items-start gap-2">
                        {STRATEGY_ICON[s.strategy]}
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-gray-900 leading-tight">{s.label}</p>
                          <p className="text-xs text-gray-500 mt-0.5 leading-snug">{s.description}</p>
                        </div>
                        {isSelected && <CheckCircle2 className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />}
                      </div>

                      <div className="pt-2 border-t border-gray-100">
                        <div className="text-2xl font-bold text-gray-900">{fmtCurrency(s.totalLandedInr)}</div>
                        <div className="text-xs text-gray-400 mt-0.5">total landed INR</div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-xs">
                        <span className="flex items-center gap-1 border rounded-full px-2 py-0.5 bg-white">
                          <Users className="h-3 w-3 text-gray-400" />
                          {s.vendorCount} vendor{s.vendorCount !== 1 ? "s" : ""}
                        </span>
                        <span className="flex items-center gap-1 border rounded-full px-2 py-0.5 bg-white">
                          <BarChart3 className="h-3 w-3 text-gray-400" />
                          {s.allocations.length}/{rfxLineCount} lines
                        </span>
                        {s.unallocatedLines.length > 0 && (
                          <Badge variant="warning" className="text-[10px] rounded-full">
                            {s.unallocatedLines.length} gap{s.unallocatedLines.length !== 1 ? "s" : ""}
                          </Badge>
                        )}
                      </div>

                      {/* Vendor names */}
                      <div className="text-xs text-gray-500 leading-relaxed">
                        {vendorNames.join(" · ")}
                      </div>

                      {/* Savings vs worst */}
                      {savings > 0 && (
                        <div className="text-xs text-green-700 font-medium">
                          ↓ {fmtCurrency(savings)} ({fmt(s.savingsPct, 1)}%) vs most expensive
                        </div>
                      )}
                      {isWorst && (
                        <div className="text-xs text-gray-400">Highest-cost option</div>
                      )}

                      {/* Vendor scores for MOST_VALUE */}
                      {s.strategy === "MOST_VALUE" && s.vendorScores && (
                        <div className="border-t border-gray-100 pt-2 flex flex-col gap-1">
                          {s.vendorScores
                            .sort((a, b) => b.totalScore - a.totalScore)
                            .slice(0, 3)
                            .map(vs => (
                              <div key={vs.vendorId} className="flex items-center gap-2 text-xs">
                                <span className="font-medium text-gray-700 truncate flex-1">{vs.vendorName}</span>
                                <span className={cn(
                                  "px-1.5 py-0.5 rounded font-mono text-[10px]",
                                  vs.totalScore >= 70 ? "bg-purple-100 text-purple-700" :
                                  vs.totalScore >= 50 ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-500"
                                )}>
                                  {vs.totalScore.toFixed(0)}
                                </span>
                                <Shield className={cn("h-3 w-3 shrink-0",
                                  vs.fxRisk === "LOW" ? "text-green-500" :
                                  vs.fxRisk === "MEDIUM" ? "text-amber-500" : "text-red-500"
                                )} />
                                <Clock className="h-3 w-3 text-gray-400 shrink-0" />
                                <span className="text-gray-400 text-[10px]">{vs.avgLeadDays}d</span>
                              </div>
                            ))}
                        </div>
                      )}

                      {/* Rationale bullets */}
                      {s.rationale.length > 0 && (
                        <div className="border-t border-gray-100 pt-2 space-y-0.5">
                          {s.rationale.slice(0, 2).map((r, i) => (
                            <p key={i} className="text-[11px] text-gray-500 leading-snug">• {r}</p>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* View line breakdown toggle */}
                  <button
                    className="text-xs text-gray-500 hover:text-gray-800 flex items-center gap-1 mt-1 ml-1 transition-colors"
                    onClick={() => toggleBreakdown(s.strategy)}
                  >
                    {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    {isExpanded ? "Hide" : "View"} line breakdown
                  </button>

                  {/* Line breakdown table */}
                  {isExpanded && (
                    <div className="border rounded-lg overflow-hidden mt-1 shadow-sm">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-gray-50 border-b">
                            <th className="text-left px-2 py-1.5 font-medium text-gray-500">#</th>
                            <th className="text-left px-2 py-1.5 font-medium text-gray-500">Description</th>
                            <th className="text-left px-2 py-1.5 font-medium text-gray-500">Vendor</th>
                            <th className="text-right px-2 py-1.5 font-medium text-gray-500">Total INR</th>
                            <th className="text-left px-2 py-1.5 font-medium text-gray-500 hidden lg:table-cell">Why</th>
                          </tr>
                        </thead>
                        <tbody>
                          {s.allocations
                            .slice()
                            .sort((a, b) => a.lineNo - b.lineNo)
                            .map((a, i) => {
                              const meta = rfxLineMap[a.rfxLineId];
                              return (
                                <tr key={a.rfxLineId} className={`border-b last:border-0 ${i % 2 === 0 ? "bg-white" : "bg-gray-50/40"}`}>
                                  <td className="px-2 py-1.5 text-gray-400 font-mono">{a.lineNo}</td>
                                  <td className="px-2 py-1.5 text-gray-700 max-w-[160px] truncate">{meta?.description ?? "—"}</td>
                                  <td className="px-2 py-1.5 font-medium text-gray-800">{a.vendorName}</td>
                                  <td className="px-2 py-1.5 text-right font-mono text-gray-900">{fmtCurrency(a.landedInr)}</td>
                                  <td className="px-2 py-1.5 text-gray-400 hidden lg:table-cell max-w-[200px] truncate">{a.reason}</td>
                                </tr>
                              );
                            })}
                        </tbody>
                        {s.unallocatedLines.length > 0 && (
                          <tfoot>
                            <tr className="bg-amber-50">
                              <td colSpan={5} className="px-2 py-1.5 text-amber-600 text-[11px]">
                                ⚠ {s.unallocatedLines.length} line(s) could not be allocated — no vendor quoted them.
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  )}
                </div>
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
            {loading
              ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Recording award…</>
              : <><Trophy className="h-4 w-4 mr-2" />Record award decision</>}
          </Button>
        </>
      )}

      {/* Decision view */}
      {decision && (
        <div className="border rounded-lg bg-white p-5 flex flex-col gap-4">
          <button
            className="flex items-center justify-between w-full text-left"
            onClick={() => setRationaleOpen(v => !v)}
          >
            <span className="font-semibold text-gray-800">Award rationale</span>
            {rationaleOpen ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
          </button>
          {rationaleOpen && (
            <pre className="text-xs text-gray-700 whitespace-pre-wrap font-mono leading-relaxed bg-gray-50 rounded p-4">
              {decision.rationale}
            </pre>
          )}
        </div>
      )}

      {decision && decision.allocations.length > 0 && (
        <div className="border rounded-lg overflow-hidden">
          <div className="bg-gray-50 border-b px-3 py-2">
            <h3 className="font-medium text-sm text-gray-700">Allocation table</h3>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-left px-3 py-2.5 font-medium text-gray-600 text-xs">#</th>
                <th className="text-left px-3 py-2.5 font-medium text-gray-600 text-xs">Description</th>
                <th className="text-left px-3 py-2.5 font-medium text-gray-600 text-xs">Vendor</th>
                <th className="text-right px-3 py-2.5 font-medium text-gray-600 text-xs">Landed INR</th>
                <th className="text-left px-3 py-2.5 font-medium text-gray-600 text-xs hidden md:table-cell">Reason</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const allAlloc = [...scenarios, ...gatedScenarios].flatMap(s => s.allocations);
                return decision.allocations
                  .slice()
                  .sort((a, b) => {
                    const la = allAlloc.find(x => x.rfxLineId === a.rfxLineId);
                    const lb = allAlloc.find(x => x.rfxLineId === b.rfxLineId);
                    return (la?.lineNo ?? 0) - (lb?.lineNo ?? 0);
                  })
                  .map((a, i) => {
                    const lineInfo = allAlloc.find(x => x.rfxLineId === a.rfxLineId);
                    const meta     = rfxLineMap[a.rfxLineId];
                    return (
                      <tr key={a.rfxLineId} className={`border-b last:border-0 ${i % 2 === 0 ? "bg-white" : "bg-gray-50/40"}`}>
                        <td className="px-3 py-2 font-mono text-xs text-gray-500">{lineInfo?.lineNo ?? "—"}</td>
                        <td className="px-3 py-2 text-gray-700 text-xs">{meta?.description ?? "—"}</td>
                        <td className="px-3 py-2 font-medium text-sm">{lineInfo?.vendorName ?? a.vendorId.slice(0, 8)}</td>
                        <td className="px-3 py-2 text-right font-mono text-sm">{fmtCurrency(a.landedInr)}</td>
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
