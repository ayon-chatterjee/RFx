"use client";
import { useState } from "react";
import { Download, Table2, BarChart3 } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

interface Props {
  result: Record<string, unknown>;
}

// Which raw numeric field to chart per result type, and its axis label.
// These numbers come straight from lib/analyst/executor.ts — the LLM never
// computes or sees them, it only narrates around what's rendered here.
const CHART_FIELD: Record<string, { key: string; label: string; xKey: string }> = {
  coverage: { key: "pctNum", label: "% lines quoted", xKey: "vendor" },
  cheapest_per_line: { key: "costPerUnitNum", label: "Landed cost per unit (INR)", xKey: "lineNo" },
  vendor_comparison: { key: "totalLandedInrNum", label: "Total landed cost (INR)", xKey: "vendor" },
};

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]).filter(k => !k.endsWith("Num"));
  const escape = (v: unknown) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(",")];
  for (const row of rows) lines.push(headers.map(h => escape(row[h])).join(","));
  return lines.join("\n");
}

function downloadCsv(rows: Array<Record<string, unknown>>, filename: string) {
  const csv = toCsv(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function AnalystResultView({ result }: Props) {
  const [view, setView] = useState<"table" | "chart">("table");

  const type = result.type as string | undefined;
  const rows = result.rows as Array<Record<string, unknown>> | undefined;

  if (!type || !Array.isArray(rows) || rows.length === 0) return null;

  const headers = Object.keys(rows[0]).filter(k => !k.endsWith("Num"));
  const chartSpec = CHART_FIELD[type];
  const hasChart = !!chartSpec && rows.some(r => typeof r[chartSpec.key] === "number");

  return (
    <div className="mt-2 border rounded-lg bg-white overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-gray-50 border-b">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setView("table")}
            className={cn(
              "flex items-center gap-1 text-xs px-2 py-1 rounded transition-colors",
              view === "table" ? "bg-white border shadow-sm text-gray-800" : "text-gray-400 hover:text-gray-600"
            )}
          >
            <Table2 className="h-3 w-3" /> Table
          </button>
          {hasChart && (
            <button
              onClick={() => setView("chart")}
              className={cn(
                "flex items-center gap-1 text-xs px-2 py-1 rounded transition-colors",
                view === "chart" ? "bg-white border shadow-sm text-gray-800" : "text-gray-400 hover:text-gray-600"
              )}
            >
              <BarChart3 className="h-3 w-3" /> Chart
            </button>
          )}
        </div>
        <button
          onClick={() => downloadCsv(rows, `${type}.csv`)}
          className="flex items-center gap-1 text-xs text-gray-500 hover:text-blue-600 px-2 py-1"
        >
          <Download className="h-3 w-3" /> Export CSV
        </button>
      </div>

      {view === "table" ? (
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-gray-50">
              <tr className="border-b">
                {headers.map(h => (
                  <th key={h} className="text-left px-2.5 py-1.5 font-medium text-gray-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className={cn("border-b last:border-0", i % 2 === 0 ? "bg-white" : "bg-gray-50/40")}>
                  {headers.map(h => (
                    <td key={h} className="px-2.5 py-1.5 text-gray-700 whitespace-nowrap font-mono">{String(row[h] ?? "—")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        hasChart && (
          <div className="p-3" style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey={chartSpec.xKey} tick={{ fontSize: 10 }} interval={0} angle={-30} textAnchor="end" height={50} />
                <YAxis tick={{ fontSize: 10 }} label={{ value: chartSpec.label, angle: -90, position: "insideLeft", fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey={chartSpec.key} fill="#3b82f6" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )
      )}
    </div>
  );
}
