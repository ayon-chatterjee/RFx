"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ExternalLink, AlertCircle, MinusCircle, HelpCircle, CheckCircle2 } from "lucide-react";
import { cn, fmtCurrency, fmt, confidenceColor } from "@/lib/utils";

interface RfxLine {
  id: string; lineNo: number; description: string; uom: string; quantity: number; hsCode?: string;
}
interface Vendor {
  id: string; name: string; country: string; currency: string; incoterm: string;
}
interface Cell {
  state: string; vendorId: string; quoteId?: string; quoteLineId?: string;
  normalizedLandedCost?: number | null; rawUnitPrice?: number | null; rawCurrency?: string | null;
  rawUom?: string | null; confidence?: number | null; provenance?: string; assumptions?: string;
}
interface GridRow {
  rfxLine: RfxLine; cells: Cell[]; minCost: number | null;
}
interface VendorCoverage { vendorId: string; quoted: number; total: number; }

interface Props {
  rfxLines: RfxLine[];
  vendors: Vendor[];
  gridData: GridRow[];
  vendorCoverage: VendorCoverage[];
  eventId: string;
}

const STATE_ICON: Record<string, React.ReactNode> = {
  NOT_QUOTED: <MinusCircle className="h-3.5 w-3.5 text-gray-400" />,
  NOT_DISPATCHED: <MinusCircle className="h-3.5 w-3.5 text-gray-300" />,
  NO_BID: <MinusCircle className="h-3.5 w-3.5 text-orange-400" />,
  ILLEGIBLE: <AlertCircle className="h-3.5 w-3.5 text-red-400" />,
  UNRESOLVABLE: <AlertCircle className="h-3.5 w-3.5 text-red-400" />,
  CONFLICTED: <AlertCircle className="h-3.5 w-3.5 text-red-400" />,
};

const STATE_LABEL: Record<string, string> = {
  NOT_QUOTED: "Not quoted",
  NOT_DISPATCHED: "Not dispatched",
  NO_BID: "No bid",
  ILLEGIBLE: "Illegible",
  UNRESOLVABLE: "Unresolvable UoM",
  CONFLICTED: "Conflicted",
};

function ConfBadge({ confidence }: { confidence?: number | null }) {
  if (confidence === null || confidence === undefined) return null;
  const pct = Math.round(confidence * 100);
  const cls = confidence >= 0.9 ? "conf-high" : confidence >= 0.7 ? "conf-mid" : "conf-low";
  return (
    <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-mono leading-none", cls)}>
      {pct}%
    </span>
  );
}

function ProvenanceHint({ provenance, assumptions }: { provenance?: string; assumptions?: string }) {
  let prov: Record<string, unknown> = {};
  let assum: Record<string, unknown> = {};
  try { prov = JSON.parse(provenance ?? "{}"); } catch {}
  try { assum = JSON.parse(assumptions ?? "{}"); } catch {}

  const snippet = (prov as { snippet?: string }).snippet;
  const notes = (assum as { notes?: string[] }).notes ?? [];

  if (!snippet && notes.length === 0) return null;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <ExternalLink className="source-icon h-3 w-3 text-blue-400 cursor-pointer shrink-0" />
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs space-y-1 p-3">
          {snippet && (
            <div>
              <span className="font-semibold">Source:</span>{" "}
              <span className="font-mono text-[11px] bg-gray-100 px-1 rounded">{snippet}</span>
            </div>
          )}
          {(prov as { cellRef?: string }).cellRef && (
            <div><span className="font-semibold">Cell:</span> {(prov as { cellRef: string }).cellRef}</div>
          )}
          {(prov as { page?: number }).page && (
            <div><span className="font-semibold">Page:</span> {(prov as { page: number }).page}</div>
          )}
          {notes.map((n, i) => <div key={i} className="text-gray-400">{n}</div>)}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export default function CompareGrid({ rfxLines, vendors, gridData, vendorCoverage, eventId }: Props) {
  const [highlightMin, setHighlightMin] = useState(true);

  if (vendors.length === 0) {
    return (
      <div className="text-center py-16 border-2 border-dashed rounded-lg text-gray-400">
        No vendors dispatched yet.{" "}
        <a href={`/events/${eventId}/dispatch`} className="text-blue-500 underline">Dispatch now</a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Controls */}
      <div className="flex items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={highlightMin}
            onChange={e => setHighlightMin(e.target.checked)}
            className="h-3 w-3 accent-blue-600"
          />
          Highlight cheapest per line
        </label>
      </div>

      {/* Vendor coverage summary */}
      <div className="flex gap-2 flex-wrap">
        {vendors.map(v => {
          const cov = vendorCoverage.find(c => c.vendorId === v.id);
          const pct = cov ? Math.round((cov.quoted / cov.total) * 100) : 0;
          return (
            <div key={v.id} className="flex items-center gap-1.5 border rounded px-2 py-1 text-xs bg-white">
              <span className="font-medium">{v.name}</span>
              <span className="text-gray-400">{v.country}</span>
              <span className={cn("font-mono", pct === 100 ? "text-green-600" : pct > 70 ? "text-yellow-600" : "text-red-500")}>
                {pct}%
              </span>
            </div>
          );
        })}
      </div>

      {/* Main grid */}
      <div className="overflow-x-auto border rounded-lg">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b">
              <th className="text-left px-3 py-2.5 font-medium text-gray-600 w-8">#</th>
              <th className="text-left px-3 py-2.5 font-medium text-gray-600 min-w-[220px]">Line item</th>
              <th className="text-right px-3 py-2.5 font-medium text-gray-500 text-xs">Qty</th>
              {vendors.map(v => (
                <th key={v.id} className="text-right px-3 py-2.5 font-medium text-gray-600 min-w-[140px]">
                  <div>{v.name}</div>
                  <div className="text-xs text-gray-400 font-normal">{v.country} · {v.incoterm} · {v.currency}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gridData.map(({ rfxLine, cells, minCost }, rowIdx) => (
              <tr
                key={rfxLine.id}
                className={cn(
                  "border-b last:border-0 hover:bg-blue-50/30 transition-colors",
                  rowIdx % 2 === 0 ? "bg-white" : "bg-gray-50/40"
                )}
              >
                <td className="px-3 py-2 text-gray-400 text-xs font-mono">{rfxLine.lineNo}</td>
                <td className="px-3 py-2">
                  <div className="font-medium text-gray-900 leading-snug">{rfxLine.description}</div>
                  <div className="text-xs text-gray-400 mt-0.5 flex gap-2">
                    <span>{rfxLine.uom}</span>
                    {rfxLine.hsCode && <span className="font-mono">HS {rfxLine.hsCode}</span>}
                  </div>
                </td>
                <td className="px-3 py-2 text-right text-xs text-gray-500 font-mono">
                  {rfxLine.quantity.toLocaleString("en-IN")}
                </td>
                {cells.map(cell => {
                  const isMin = highlightMin && minCost !== null &&
                    cell.state === "QUOTED" &&
                    cell.normalizedLandedCost !== null &&
                    cell.normalizedLandedCost !== undefined &&
                    Math.abs(cell.normalizedLandedCost - minCost) < 0.001;

                  if (cell.state === "QUOTED" && cell.normalizedLandedCost !== null && cell.normalizedLandedCost !== undefined) {
                    return (
                      <td
                        key={cell.vendorId}
                        className={cn(
                          "px-3 py-2 text-right grid-cell",
                          isMin ? "bg-green-50" : ""
                        )}
                      >
                        <div className="flex items-center justify-end gap-1.5">
                          <ProvenanceHint provenance={cell.provenance} assumptions={cell.assumptions} />
                          <ConfBadge confidence={cell.confidence} />
                          {isMin && <CheckCircle2 className="h-3.5 w-3.5 text-green-500 shrink-0" />}
                        </div>
                        <div className={cn("font-mono font-semibold", isMin ? "text-green-700" : "text-gray-900")}>
                          {fmtCurrency(cell.normalizedLandedCost)}
                        </div>
                        {cell.rawUnitPrice !== null && cell.rawUnitPrice !== undefined && (
                          <div className="text-xs text-gray-400 font-mono">
                            {cell.rawCurrency} {fmt(cell.rawUnitPrice, 2)}/{cell.rawUom}
                          </div>
                        )}
                      </td>
                    );
                  }

                  return (
                    <td key={cell.vendorId} className="px-3 py-2 text-right text-xs">
                      <div className="flex items-center justify-end gap-1 text-gray-400">
                        {STATE_ICON[cell.state] ?? <HelpCircle className="h-3.5 w-3.5" />}
                        <span>{STATE_LABEL[cell.state] ?? cell.state}</span>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-gray-400">
        All costs shown in INR, landed at delivery location, net of creditable taxes.
        Costs without a normalised value are shown as-extracted — check exceptions.
      </p>
    </div>
  );
}
