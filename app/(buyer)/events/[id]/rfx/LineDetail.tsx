"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  ChevronDown, ChevronUp, Package, Ruler, FlaskConical,
  BadgeCheck, DollarSign, AlertTriangle, ShieldCheck, Scale,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface RfxLineData {
  id: string;
  lineNo: number;
  description: string;
  quantity: number;
  uom: string;
  hsCode: string | null;
  weightPerUnit: number | null;
  deliveryLocation: string | null;
  // identification
  buyerPartNo: string | null;
  mfgPartNo: string | null;
  drawingRef: string | null;
  // spec
  dimensions: string | null;   // JSON
  material: string | null;
  standards: string;           // JSON[]
  certifications: string;      // JSON[]
  color: string | null;
  brandPreference: string;
  approvedBrands: string;      // JSON[]
  // commercial
  moq: number | null;
  packUom: string | null;
  targetPrice: number | null;
  targetCurrency: string | null;
  priceValidityDays: number | null;
  sampleRequired: boolean;
  // evaluation
  substitutionAllowed: boolean;
  isGateItem: boolean;
  evaluationWeight: number | null;
}

function parsej<T>(s: string, fallback: T): T {
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

function fmtDims(raw: string | null): string {
  if (!raw) return "";
  const d = parsej<Record<string, unknown>>(raw, {});
  const unit = d.unit as string ?? "mm";
  const parts: string[] = [];
  if (d.l)        parts.push(`L ${d.l}`);
  if (d.w)        parts.push(`W ${d.w}`);
  if (d.h)        parts.push(`H ${d.h}`);
  if (d.diameter) parts.push(`⌀ ${d.diameter}`);
  return parts.length ? `${parts.join(" × ")} ${unit}` : "";
}

const BRAND_LABEL: Record<string, string> = {
  ANY:           "Any brand accepted",
  APPROVED_LIST: "Approved list only",
  EXACT_MAKE:    "Exact make required",
};

export default function LineDetail({
  line,
  defaultOpen = false,
}: {
  line: RfxLineData;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  const standards     = parsej<string[]>(line.standards, []);
  const certs         = parsej<string[]>(line.certifications, []);
  const brands        = parsej<string[]>(line.approvedBrands, []);
  const dimStr        = fmtDims(line.dimensions);

  const hasSpec       = line.material || dimStr || standards.length || certs.length || line.color;
  const hasCommercial = line.moq || line.packUom || line.targetPrice || line.priceValidityDays || line.sampleRequired;
  const hasEval       = !line.substitutionAllowed || line.isGateItem || line.evaluationWeight;

  return (
    <div className={cn(
      "border rounded-xl transition-all",
      line.isGateItem
        ? "border-amber-200 bg-amber-50/20"
        : open ? "border-blue-200 bg-white shadow-sm" : "border-gray-200 bg-white hover:border-gray-300"
    )}>
      {/* Row header — always visible */}
      <button
        className="w-full text-left px-4 py-3 flex items-start gap-3"
        onClick={() => setOpen(v => !v)}
      >
        {/* Line number */}
        <span className="text-xs font-mono text-gray-400 mt-0.5 w-6 shrink-0">{line.lineNo}</span>

        {/* Main info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2 flex-wrap">
            <span className="font-medium text-gray-900 leading-tight">{line.description}</span>
            {line.isGateItem && (
              <Badge variant="warning" className="text-[10px] shrink-0 flex items-center gap-1">
                <AlertTriangle className="h-2.5 w-2.5" /> Gate item
              </Badge>
            )}
            {line.sampleRequired && (
              <Badge variant="secondary" className="text-[10px] shrink-0">Sample req.</Badge>
            )}
            {!line.substitutionAllowed && (
              <Badge variant="secondary" className="text-[10px] shrink-0">No sub.</Badge>
            )}
          </div>

          {/* Quick facts row */}
          <div className="flex items-center gap-3 mt-1 text-xs text-gray-400 flex-wrap">
            <span className="font-mono font-medium text-gray-700">
              {line.quantity.toLocaleString("en-IN")} {line.uom}
            </span>
            {line.buyerPartNo && <span className="font-mono text-blue-600">{line.buyerPartNo}</span>}
            {line.hsCode && <span>HS {line.hsCode}</span>}
            {line.moq && <span>MOQ {line.moq.toLocaleString("en-IN")} {line.uom}</span>}
            {line.targetPrice != null && (
              <span className="text-green-700 font-medium">
                Target ≤ {line.targetCurrency} {line.targetPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </span>
            )}
            {dimStr && <span className="text-gray-400">{dimStr}</span>}
          </div>
        </div>

        {/* Toggle */}
        <div className="text-gray-400 mt-0.5 shrink-0">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </div>
      </button>

      {/* Expanded detail */}
      {open && (
        <div className="border-t border-gray-100 px-4 pb-4">
          <div className="grid md:grid-cols-3 gap-4 mt-4">

            {/* ── Specification ── */}
            {hasSpec && (
              <section className="flex flex-col gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <FlaskConical className="h-3.5 w-3.5" /> Specification
                </h4>
                <dl className="flex flex-col gap-1.5 text-sm">
                  {line.material && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Material / grade</dt>
                      <dd className="text-gray-800 leading-snug">{line.material}</dd>
                    </div>
                  )}
                  {dimStr && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Dimensions</dt>
                      <dd className="font-mono text-gray-700">{dimStr}</dd>
                    </div>
                  )}
                  {line.color && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Colour / finish</dt>
                      <dd className="text-gray-700">{line.color}</dd>
                    </div>
                  )}
                  {standards.length > 0 && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Standards</dt>
                      <dd className="flex flex-wrap gap-1 mt-0.5">
                        {standards.map(s => (
                          <span key={s} className="text-[11px] bg-blue-50 text-blue-700 border border-blue-100 rounded px-1.5 py-0.5 font-mono">
                            {s}
                          </span>
                        ))}
                      </dd>
                    </div>
                  )}
                  {certs.length > 0 && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Certifications</dt>
                      <dd className="flex flex-wrap gap-1 mt-0.5">
                        {certs.map(c => (
                          <span key={c} className="text-[11px] bg-green-50 text-green-700 border border-green-100 rounded px-1.5 py-0.5 flex items-center gap-0.5">
                            <BadgeCheck className="h-2.5 w-2.5" /> {c}
                          </span>
                        ))}
                      </dd>
                    </div>
                  )}
                  {line.weightPerUnit != null && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Weight / unit</dt>
                      <dd className="font-mono text-gray-700">{line.weightPerUnit} kg</dd>
                    </div>
                  )}
                  {line.brandPreference !== "ANY" && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Brand preference</dt>
                      <dd className="text-gray-700">{BRAND_LABEL[line.brandPreference]}</dd>
                      {brands.length > 0 && (
                        <dd className="text-xs text-gray-500 mt-0.5">{brands.join(", ")}</dd>
                      )}
                    </div>
                  )}
                </dl>
              </section>
            )}

            {/* ── Commercial ── */}
            {hasCommercial && (
              <section className="flex flex-col gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <DollarSign className="h-3.5 w-3.5" /> Commercial
                </h4>
                <dl className="flex flex-col gap-1.5 text-sm">
                  <div>
                    <dt className="text-[11px] text-gray-400">Required qty</dt>
                    <dd className="font-mono text-gray-700">{line.quantity.toLocaleString("en-IN")} {line.uom}</dd>
                  </div>
                  {line.moq != null && (
                    <div>
                      <dt className="text-[11px] text-gray-400">MOQ</dt>
                      <dd className="font-mono text-gray-700">{line.moq.toLocaleString("en-IN")} {line.uom}</dd>
                    </div>
                  )}
                  {line.packUom && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Pack / sell unit</dt>
                      <dd className="text-gray-700">{line.packUom}</dd>
                    </div>
                  )}
                  {line.targetPrice != null && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Target price (buyer only)</dt>
                      <dd className="font-mono font-semibold text-green-700">
                        {line.targetCurrency ?? "INR"} {line.targetPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })} / {line.uom}
                      </dd>
                    </div>
                  )}
                  {line.priceValidityDays != null && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Price validity req.</dt>
                      <dd className="text-gray-700">{line.priceValidityDays} days</dd>
                    </div>
                  )}
                  {line.sampleRequired && (
                    <div className="flex items-center gap-1.5 text-amber-700 text-xs border border-amber-200 bg-amber-50 rounded-lg px-2.5 py-1.5">
                      <Package className="h-3 w-3 shrink-0" />
                      Sample required before order
                    </div>
                  )}
                  {line.deliveryLocation && (
                    <div>
                      <dt className="text-[11px] text-gray-400">Delivery location</dt>
                      <dd className="text-gray-700">{line.deliveryLocation}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}

            {/* ── Identification & Evaluation ── */}
            <section className="flex flex-col gap-2">
              {(line.buyerPartNo || line.mfgPartNo || line.drawingRef || line.hsCode) && (
                <>
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    <Ruler className="h-3.5 w-3.5" /> Identification
                  </h4>
                  <dl className="flex flex-col gap-1.5 text-sm">
                    {line.buyerPartNo && (
                      <div>
                        <dt className="text-[11px] text-gray-400">Buyer part no.</dt>
                        <dd className="font-mono text-blue-700">{line.buyerPartNo}</dd>
                      </div>
                    )}
                    {line.mfgPartNo && (
                      <div>
                        <dt className="text-[11px] text-gray-400">Mfg. part no.</dt>
                        <dd className="font-mono text-gray-700">{line.mfgPartNo}</dd>
                      </div>
                    )}
                    {line.drawingRef && (
                      <div>
                        <dt className="text-[11px] text-gray-400">Drawing / spec ref.</dt>
                        <dd className="font-mono text-gray-700">{line.drawingRef}</dd>
                      </div>
                    )}
                    {line.hsCode && (
                      <div>
                        <dt className="text-[11px] text-gray-400">HS code</dt>
                        <dd className="font-mono text-gray-700">{line.hsCode}</dd>
                      </div>
                    )}
                  </dl>
                </>
              )}

              {hasEval && (
                <>
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide mt-3">
                    <Scale className="h-3.5 w-3.5" /> Evaluation
                  </h4>
                  <dl className="flex flex-col gap-1.5 text-sm">
                    {line.evaluationWeight != null && (
                      <div>
                        <dt className="text-[11px] text-gray-400">Weight in scoring</dt>
                        <dd className="flex items-center gap-2">
                          <div className="flex-1 bg-gray-100 rounded-full h-1.5 max-w-[100px]">
                            <div
                              className="bg-blue-500 h-1.5 rounded-full"
                              style={{ width: `${Math.min(line.evaluationWeight, 100)}%` }}
                            />
                          </div>
                          <span className="font-mono text-gray-700 text-xs">{line.evaluationWeight}%</span>
                        </dd>
                      </div>
                    )}
                    <div className="flex flex-col gap-1">
                      {line.isGateItem && (
                        <div className="flex items-center gap-1.5 text-xs text-amber-700">
                          <AlertTriangle className="h-3 w-3" /> Gate item — gaps block award
                        </div>
                      )}
                      {!line.substitutionAllowed && (
                        <div className="flex items-center gap-1.5 text-xs text-gray-600">
                          <ShieldCheck className="h-3 w-3" /> No substitution — exact spec required
                        </div>
                      )}
                      {line.substitutionAllowed && (
                        <div className="flex items-center gap-1.5 text-xs text-gray-400">
                          <ShieldCheck className="h-3 w-3" /> Equivalent / substitute accepted
                        </div>
                      )}
                    </div>
                  </dl>
                </>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
