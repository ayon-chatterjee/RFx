import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Mail, Paperclip, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { fmtDate } from "@/lib/utils";

const STATUS_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  PENDING: "secondary",
  PROCESSING: "warning",
  PROCESSED: "success",
  QUARANTINED: "error",
};

export default async function InboxPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const event = await db.rfxEvent.findUnique({ where: { id } });
  if (!event) notFound();

  const messages = await db.inboundMessage.findMany({
    where: { eventId: id },
    orderBy: { receivedAt: "desc" },
    include: {
      vendor: true,
      artifacts: true,
      supersedes: { select: { id: true, subject: true } },
      supersededBy: { select: { id: true, subject: true } },
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-gray-800">
          Inbox
          <span className="text-gray-400 font-normal ml-2 text-sm">({messages.length} messages)</span>
        </h2>
      </div>

      {messages.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed rounded-lg">
          <Mail className="h-10 w-10 text-gray-300 mx-auto mb-2" />
          <p className="text-gray-400">No messages received yet</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {messages.map(msg => (
            <div
              key={msg.id}
              className="border rounded-lg p-4 bg-white hover:border-blue-200 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-gray-900 truncate">{msg.subject}</span>
                    <Badge variant={STATUS_BADGE[msg.status] ?? "secondary"} className="text-xs shrink-0">
                      {msg.status}
                    </Badge>
                    {msg.supersededBy.length > 0 && (
                      <Badge variant="secondary" className="text-xs shrink-0">Superseded</Badge>
                    )}
                    {msg.supersedesId && (
                      <Badge variant="warning" className="text-xs shrink-0">Revision</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-xs text-gray-400">
                    <span>{msg.from}</span>
                    {msg.vendor && <span className="font-medium text-gray-600">{msg.vendor.name}</span>}
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {fmtDate(msg.receivedAt)}
                    </span>
                    {msg.attributionConfidence !== null && msg.attributionConfidence !== undefined && (
                      <span>
                        Attribution confidence:{" "}
                        <span className={msg.attributionConfidence >= 0.9 ? "text-green-600" : "text-amber-600"}>
                          {Math.round(msg.attributionConfidence * 100)}%
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Artifacts */}
                {msg.artifacts.length > 0 && (
                  <div className="flex flex-col gap-1 shrink-0">
                    {msg.artifacts.map(a => (
                      <div key={a.id} className="flex items-center gap-1.5 text-xs text-gray-500 bg-gray-50 rounded px-2 py-1">
                        <Paperclip className="h-3 w-3" />
                        <span className="max-w-[160px] truncate">{a.filename}</span>
                        {a.classifiedAs && (
                          <Badge variant="secondary" className="text-[10px] px-1 py-0">{a.classifiedAs}</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Body preview */}
              <div className="mt-3 text-sm text-gray-600 bg-gray-50 rounded px-3 py-2 line-clamp-3 font-mono text-xs leading-relaxed">
                {msg.body.slice(0, 400)}{msg.body.length > 400 ? "…" : ""}
              </div>

              {/* Supersession chain */}
              {msg.supersedesId && msg.supersedes && (
                <div className="mt-2 text-xs text-amber-600 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Supersedes: {msg.supersedes.subject}
                </div>
              )}
              {msg.supersededBy.length > 0 && (
                <div className="mt-2 text-xs text-gray-400 flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" />
                  Superseded by later revision
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
