"use client";
import { useState } from "react";
import { ChevronDown, ChevronUp, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

interface ExtractedLine {
  lineRef?: string;
  description: string;
  price: number | null;
  uom: string;
  currency: string;
  state: string;
  confidence: number | null;
}

interface LineComparison {
  lineRef: string;
  expected: { price: number | null | undefined; state?: string };
  extracted: { price: number | null; state: string };
  match: boolean;
}

interface FileResult {
  filename: string;
  status: "ok" | "error";
  parserId?: string;
  linesExtracted?: number;
  accuracy?: number | null;
  lineComparisons?: LineComparison[] | null;
  extractedLines?: ExtractedLine[];
  error?: string;
  errorType?: string;
}

export interface ScorecardData {
  files: FileResult[];
}

export default function ScorecardView({ scorecard }: { scorecard: ScorecardData }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  const ok = scorecard.files.filter(f => f.status === "ok").length;
  const failed = scorecard.files.filter(f => f.status === "error").length;
  const scored = scorecard.files.filter(f => f.accuracy != null);
  const avgAccuracy = scored.length > 0 ? scored.reduce((s, f) => s + (f.accuracy ?? 0), 0) / scored.length : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4 border rounded-lg px-4 py-3 bg-white">
        <div className="flex items-center gap-1.5 text-sm">
          <CheckCircle2 className="h-4 w-4 text-green-500" />
          <span className="font-medium">{ok}</span> parsed
        </div>
        {failed > 0 && (
          <div className="flex items-center gap-1.5 text-sm">
            <XCircle className="h-4 w-4 text-red-500" />
            <span className="font-medium">{failed}</span> failed
          </div>
        )}
        {avgAccuracy != null && (
          <div className="flex items-center gap-1.5 text-sm ml-auto">
            <span className="text-gray-400">Ground-truth accuracy:</span>
            <span className={cn("font-semibold", avgAccuracy >= 0.9 ? "text-green-600" : avgAccuracy >= 0.7 ? "text-amber-600" : "text-red-600")}>
              {(avgAccuracy * 100).toFixed(0)}%
            </span>
          </div>
        )}
      </div>

      {scorecard.files.map(f => (
        <div key={f.filename} className="border rounded-lg bg-white overflow-hidden">
          <button
            className="w-full flex items-center gap-3 px-4 py-3 text-left"
            onClick={() => setExpanded(v => v === f.filename ? null : f.filename)}
          >
            {f.status === "ok" ? (
              <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 text-red-500 shrink-0" />
            )}
            <span className="font-medium text-sm flex-1 truncate">{f.filename}</span>
            {f.status === "ok" && (
              <span className="text-xs text-gray-400">{f.linesExtracted} line{f.linesExtracted !== 1 ? "s" : ""} · parser: {f.parserId}</span>
            )}
            {f.accuracy != null && (
              <span className={cn("text-xs font-mono px-1.5 py-0.5 rounded", f.accuracy >= 0.9 ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700")}>
                {(f.accuracy * 100).toFixed(0)}%
              </span>
            )}
            {expanded === f.filename ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
          </button>

          {expanded === f.filename && (
            <div className="border-t px-4 py-3">
              {f.status === "error" ? (
                <div className="flex items-start gap-2 text-sm text-red-700 bg-red-50 rounded px-3 py-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">{f.errorType ?? "Error"}</p>
                    <p className="text-xs mt-0.5">{f.error}</p>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-gray-500">
                        <th className="text-left px-2 py-1.5">Ref</th>
                        <th className="text-left px-2 py-1.5">Description</th>
                        <th className="text-right px-2 py-1.5">Price</th>
                        <th className="text-left px-2 py-1.5">UoM</th>
                        <th className="text-left px-2 py-1.5">State</th>
                        <th className="text-right px-2 py-1.5">Confidence</th>
                        {f.lineComparisons && <th className="text-center px-2 py-1.5">Expected match</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {f.extractedLines?.map((l, i) => {
                        const cmp = f.lineComparisons?.find(c => c.lineRef === l.lineRef);
                        return (
                          <tr key={i} className={cn("border-b last:border-0", cmp && !cmp.match && "bg-red-50/50")}>
                            <td className="px-2 py-1.5 font-mono text-gray-400">{l.lineRef ?? "—"}</td>
                            <td className="px-2 py-1.5 max-w-[240px] truncate">{l.description}</td>
                            <td className="px-2 py-1.5 text-right font-mono">{l.price ?? "—"}</td>
                            <td className="px-2 py-1.5 font-mono text-gray-500">{l.uom}</td>
                            <td className="px-2 py-1.5">{l.state}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-gray-500">
                              {l.confidence != null ? `${Math.round(l.confidence * 100)}%` : "—"}
                            </td>
                            {f.lineComparisons && (
                              <td className="px-2 py-1.5 text-center">
                                {cmp ? (cmp.match ? <CheckCircle2 className="h-3.5 w-3.5 text-green-500 inline" /> : <XCircle className="h-3.5 w-3.5 text-red-500 inline" />) : "—"}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
