import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Send, Clock, CheckCircle2, XCircle, AlertCircle } from "lucide-react";
import { fmtDate } from "@/lib/utils";

const DELIVERY_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  PENDING: "secondary",
  SENT: "warning",
  DELIVERED: "success",
  FAILED: "error",
};

const DELIVERY_ICON: Record<string, React.ReactNode> = {
  PENDING: <Clock className="h-4 w-4 text-gray-400" />,
  SENT: <Send className="h-4 w-4 text-blue-500" />,
  DELIVERED: <CheckCircle2 className="h-4 w-4 text-green-500" />,
  FAILED: <XCircle className="h-4 w-4 text-red-500" />,
};

export default async function DispatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const dispatches = await db.dispatch.findMany({
    where: { eventId: id },
    orderBy: { sentAt: "desc" },
    include: { vendor: true },
  });

  // Vendors not yet dispatched
  const dispatchedVendorIds = new Set(dispatches.map(d => d.vendorId));
  const allVendors = await db.vendor.findMany({ orderBy: { name: "asc" } });
  const undispatched = allVendors.filter(v => !dispatchedVendorIds.has(v.id));

  const sentCount = dispatches.filter(d => d.deliveryStatus !== "PENDING").length;
  const deliveredCount = dispatches.filter(d => d.deliveryStatus === "DELIVERED").length;

  return (
    <div className="flex flex-col gap-6">
      {/* Summary */}
      <div className="grid grid-cols-3 gap-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-2xl font-bold">{dispatches.length}</div>
            <div className="text-sm text-gray-500">Dispatched</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-2xl font-bold text-blue-600">{sentCount}</div>
            <div className="text-sm text-gray-500">Sent</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-2xl font-bold text-green-600">{deliveredCount}</div>
            <div className="text-sm text-gray-500">Delivered</div>
          </CardContent>
        </Card>
      </div>

      {/* Active dispatches */}
      <section>
        <h2 className="font-semibold text-gray-800 mb-3">
          Dispatches
          <span className="text-gray-400 font-normal ml-2 text-sm">({dispatches.length})</span>
        </h2>
        {dispatches.length === 0 ? (
          <div className="text-center py-12 border-2 border-dashed rounded-lg">
            <Send className="h-10 w-10 text-gray-300 mx-auto mb-2" />
            <p className="text-gray-400">No dispatches yet</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {dispatches.map(d => (
              <div key={d.id} className="flex items-center gap-4 border rounded-lg px-4 py-3 bg-white">
                <div className="shrink-0">
                  {DELIVERY_ICON[d.deliveryStatus] ?? <AlertCircle className="h-4 w-4 text-gray-400" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900">{d.vendor.name}</span>
                    <Badge variant={DELIVERY_BADGE[d.deliveryStatus] ?? "secondary"} className="text-xs">
                      {d.deliveryStatus}
                    </Badge>
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5 flex gap-3">
                    <span>{d.vendor.contactEmail}</span>
                    <span>{d.vendor.country}</span>
                    <span>{d.vendor.channel}</span>
                    {d.sentAt && <span>Sent {fmtDate(d.sentAt)}</span>}
                    {d.deadline && <span>Deadline {fmtDate(d.deadline)}</span>}
                    {d.remindersSent > 0 && (
                      <span className="text-amber-500">{d.remindersSent} reminder{d.remindersSent > 1 ? "s" : ""} sent</span>
                    )}
                  </div>
                </div>
                <div className="shrink-0 font-mono text-xs text-gray-300 hidden md:block">
                  {d.threadToken.slice(0, 12)}…
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Undispatched vendors */}
      {undispatched.length > 0 && (
        <section>
          <h2 className="font-semibold text-gray-800 mb-3">
            Vendors not dispatched
            <span className="text-gray-400 font-normal ml-2 text-sm">({undispatched.length})</span>
          </h2>
          <div className="flex flex-col gap-2">
            {undispatched.map(v => (
              <div key={v.id} className="flex items-center gap-3 border border-dashed rounded-lg px-4 py-3 text-gray-500">
                <span className="font-medium">{v.name}</span>
                <span className="text-sm">{v.country}</span>
                <span className="text-sm">{v.contactEmail}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
