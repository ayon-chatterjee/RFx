import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle } from "lucide-react";
import { fmtDate, fmt } from "@/lib/utils";
import ExceptionActions from "./ExceptionActions";

const TYPE_LABEL: Record<string, string> = {
  UNRESOLVABLE_UOM: "Unresolvable UoM",
  MISSING_PRICE: "Missing price",
  AMBIGUOUS_MATCH: "Ambiguous line match",
  CURRENCY_INFERRED: "Currency inferred",
  ILLEGIBLE: "Illegible",
  OUTLIER: "Outlier price",
  CONFLICT: "Conflicting values",
  INJECTION_DETECTED: "Injection detected",
};

const STATUS_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  OPEN: "error",
  ACCEPTED: "success",
  CORRECTED: "success",
  DISMISSED: "secondary",
};

export default async function ExceptionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const exceptions = await db.exception.findMany({
    where: { eventId: id },
    orderBy: [
      { status: "asc" }, // OPEN first (alpha)
      { priority: "desc" },
    ],
    include: {
      quoteLine: {
        include: {
          quote: { include: { vendor: true } },
          rfxLine: true,
        },
      },
      rfxLine: true,
    },
  });

  const openCount = exceptions.filter(e => e.status === "OPEN").length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h2 className="font-semibold text-gray-800">Exceptions</h2>
        {openCount > 0 && (
          <Badge variant="error">
            {openCount} open
          </Badge>
        )}
        <span className="text-sm text-gray-400">{exceptions.length} total</span>
      </div>

      {exceptions.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed rounded-lg">
          <AlertTriangle className="h-10 w-10 text-gray-300 mx-auto mb-2" />
          <p className="text-gray-400">No exceptions — clean slate</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {exceptions.map(exc => {
            const vendor = exc.quoteLine?.quote.vendor;
            const line = exc.rfxLine ?? exc.quoteLine?.rfxLine;

            return (
              <div
                key={exc.id}
                className={`border rounded-lg p-4 bg-white ${exc.status === "OPEN" ? "border-amber-200" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant={STATUS_BADGE[exc.status] ?? "secondary"} className="text-xs">
                        {exc.status}
                      </Badge>
                      <span className="font-medium text-gray-900">
                        {TYPE_LABEL[exc.type] ?? exc.type}
                      </span>
                    </div>

                    <p className="text-sm text-gray-600 mt-1">{exc.reason}</p>

                    <div className="flex items-center gap-4 mt-2 text-xs text-gray-400 flex-wrap">
                      {vendor && <span className="font-medium text-gray-600">{vendor.name}</span>}
                      {line && (
                        <span>
                          Line {line.lineNo}: {line.description}
                        </span>
                      )}
                      {exc.rupeeImpact != null && (
                        <span className="text-amber-600 font-medium">
                          ±₹{fmt(exc.rupeeImpact, 0)}
                        </span>
                      )}
                      {exc.uncertainty != null && (
                        <span>Uncertainty {Math.round(exc.uncertainty * 100)}%</span>
                      )}
                      {exc.priority != null && (
                        <span>Priority score {fmt(exc.priority, 0)}</span>
                      )}
                      <span>{fmtDate(exc.createdAt)}</span>
                    </div>

                    {exc.resolvedBy && (
                      <p className="text-xs text-gray-400 mt-2">
                        Resolved by {exc.resolvedBy}
                        {exc.resolvedAt && ` · ${fmtDate(exc.resolvedAt)}`}
                        {exc.resolutionNote && ` — ${exc.resolutionNote}`}
                      </p>
                    )}
                  </div>

                  {exc.status === "OPEN" && (
                    <ExceptionActions exceptionId={exc.id} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
