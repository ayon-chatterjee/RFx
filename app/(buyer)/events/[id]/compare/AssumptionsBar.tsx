"use client";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { fmtDate } from "@/lib/utils";

interface FxRate { vendor: string; currency: string; rate: number; date: Date | null }

interface Props {
  eventCurrency: string;
  fxRates: FxRate[];
  exceptionsCount: number;
  eventId: string;
}

export default function AssumptionsBar({ eventCurrency, fxRates, exceptionsCount, eventId }: Props) {
  const foreignRates = fxRates.filter(r => r.currency !== "INR");

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-slate-50 border rounded-lg text-xs text-gray-600">
      <span className="flex items-center gap-1 font-medium">
        <Info className="h-3.5 w-3.5 text-blue-500" />
        Assumptions
      </span>
      <span className="text-gray-300">·</span>

      <span>Comparison basis: <strong>INR landed cost, net creditable taxes</strong></span>
      <span className="text-gray-300">·</span>

      <span>
        Tax: <strong>BCD + SWS included</strong> &nbsp;|&nbsp; IGST <strong>excluded</strong> (creditable)
      </span>
      <span className="text-gray-300">·</span>

      {foreignRates.length > 0 ? (
        <span>
          FX:&nbsp;
          {foreignRates.map((r, i) => (
            <span key={r.currency}>
              {i > 0 && ", "}
              <strong>1 {r.currency} = ₹{r.rate.toFixed(2)}</strong>
              {r.date && ` (${fmtDate(r.date)})`}
            </span>
          ))}
        </span>
      ) : (
        <span className="text-gray-400">No foreign-currency quotes</span>
      )}

      {exceptionsCount > 0 && (
        <>
          <span className="text-gray-300">·</span>
          <Link
            href={`/events/${eventId}/exceptions`}
            className="flex items-center gap-1 text-amber-600 font-medium hover:underline"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {exceptionsCount} open exception{exceptionsCount !== 1 ? "s" : ""}
          </Link>
        </>
      )}
    </div>
  );
}
