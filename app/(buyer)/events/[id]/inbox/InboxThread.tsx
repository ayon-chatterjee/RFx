"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Paperclip, ChevronDown, ChevronUp, AlertTriangle, RefreshCw,
  FileSpreadsheet, FileText, Image as ImageIcon, Download, Mail, Building2,
} from "lucide-react";
import { fmtDate } from "@/lib/utils";
import { cn } from "@/lib/utils";

interface Artifact {
  id: string; filename: string; mimeType: string; classifiedAs: string | null;
}

export interface ThreadMessage {
  id:                   string;
  direction:            "inbound" | "outbound";
  subject:              string;
  from:                 string;
  body:                 string;
  timestamp:            string;
  status?:              string;
  attributionConfidence?: number | null;
  supersedesSubject?:   string | null;
  supersededBy?:        boolean;
  artifacts:            Artifact[];
}

interface Props {
  vendorName:   string;
  vendorCountry?: string | null;
  vendorEmail:  string;
  messages:     ThreadMessage[];
  defaultOpen?: boolean;
}

const STATUS_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  PENDING:     "secondary",
  PROCESSING:  "warning",
  PROCESSED:   "success",
  QUARANTINED: "error",
};

function ArtifactIcon({ mime }: { mime: string }) {
  if (mime.includes("sheet") || mime.includes("excel") || mime.includes("xlsx"))
    return <FileSpreadsheet className="h-3.5 w-3.5 text-green-600" />;
  if (mime.includes("pdf"))
    return <FileText className="h-3.5 w-3.5 text-red-500" />;
  if (mime.includes("image"))
    return <ImageIcon className="h-3.5 w-3.5 text-blue-500" />;
  return <FileText className="h-3.5 w-3.5 text-gray-400" />;
}

function MessageBubble({ msg }: { msg: ThreadMessage }) {
  const [open, setOpen] = useState(false);
  const isInbound     = msg.direction === "inbound";
  const isQuarantined = msg.status === "QUARANTINED";

  return (
    <div className={cn(
      "flex gap-3",
      isInbound ? "flex-row" : "flex-row-reverse"
    )}>
      {/* Avatar */}
      <div className={cn(
        "h-7 w-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold",
        isInbound
          ? isQuarantined ? "bg-red-100 text-red-600" : "bg-blue-100 text-blue-700"
          : "bg-gray-200 text-gray-600"
      )}>
        {isInbound
          ? <Building2 className="h-3.5 w-3.5" />
          : <Mail className="h-3.5 w-3.5" />}
      </div>

      {/* Bubble */}
      <div className={cn(
        "flex-1 max-w-[85%]",
        isInbound ? "" : "flex flex-col items-end"
      )}>
        {/* Header */}
        <button
          onClick={() => setOpen(v => !v)}
          className={cn(
            "w-full text-left rounded-xl px-3.5 py-2.5 border transition-all",
            isInbound
              ? isQuarantined
                ? "bg-red-50 border-red-200"
                : "bg-white border-gray-200 hover:border-blue-200"
              : "bg-blue-600 border-blue-600 text-white hover:bg-blue-700",
            open && !isInbound ? "rounded-b-sm" : "",
            open && isInbound  ? "rounded-b-sm border-b-0" : ""
          )}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn(
              "font-medium text-sm leading-tight",
              isInbound && isQuarantined && "line-through text-gray-400",
              !isInbound && "text-white"
            )}>
              {msg.subject}
            </span>
            {msg.status && (
              <Badge
                variant={STATUS_BADGE[msg.status] ?? "secondary"}
                className={cn("text-[10px] shrink-0", !isInbound && "opacity-80")}
              >
                {msg.status}
              </Badge>
            )}
            {msg.supersededBy && (
              <Badge variant="secondary" className="text-[10px] shrink-0">Superseded</Badge>
            )}
            {msg.supersedesSubject && (
              <Badge variant="warning" className="text-[10px] shrink-0 flex items-center gap-1">
                <RefreshCw className="h-2.5 w-2.5" /> Revision
              </Badge>
            )}
            {isQuarantined && (
              <Badge variant="error" className="text-[10px] shrink-0 flex items-center gap-1">
                <AlertTriangle className="h-2.5 w-2.5" /> Blocked
              </Badge>
            )}
          </div>

          <div className={cn(
            "flex items-center gap-2 mt-1 text-[11px] flex-wrap",
            isInbound ? "text-gray-400" : "text-blue-200"
          )}>
            <span>{msg.from}</span>
            <span>·</span>
            <span>{fmtDate(new Date(msg.timestamp))}</span>
            {msg.attributionConfidence !== null && msg.attributionConfidence !== undefined && (
              <span className={isInbound
                ? (msg.attributionConfidence >= 0.9 ? "text-green-600" : "text-amber-500")
                : "text-blue-200"
              }>
                {Math.round(msg.attributionConfidence * 100)}% confidence
              </span>
            )}
            {msg.artifacts.length > 0 && (
              <span className="flex items-center gap-0.5">
                <Paperclip className="h-2.5 w-2.5" />
                {msg.artifacts.length}
              </span>
            )}
            <span className="ml-auto">{open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}</span>
          </div>
        </button>

        {/* Expanded content */}
        {open && (
          <div className={cn(
            "border rounded-b-xl overflow-hidden",
            isInbound ? "bg-white border-gray-200 border-t-0" : "bg-white border-blue-200 border-t-0"
          )}>
            {/* Attachments */}
            {msg.artifacts.length > 0 && (
              <div className="flex flex-wrap gap-2 px-3.5 py-2.5 border-b border-gray-100">
                {msg.artifacts.map(a => (
                  <a
                    key={a.id}
                    href={`/api/artifacts/${a.id}/download`}
                    className="flex items-center gap-1.5 border rounded-lg px-2.5 py-1.5 text-xs bg-gray-50 hover:bg-blue-50 hover:border-blue-200 transition-colors group"
                    download
                  >
                    <ArtifactIcon mime={a.mimeType} />
                    <span className="font-medium text-gray-700 max-w-[180px] truncate group-hover:text-blue-700">
                      {a.filename}
                    </span>
                    <Download className="h-3 w-3 text-gray-300 group-hover:text-blue-500" />
                    {a.classifiedAs && (
                      <Badge variant="secondary" className="text-[9px] px-1 py-0">{a.classifiedAs}</Badge>
                    )}
                  </a>
                ))}
              </div>
            )}

            {/* Supersession notice */}
            {msg.supersedesSubject && (
              <div className="flex items-center gap-2 px-3.5 py-2 text-xs text-amber-700 border-b border-amber-100 bg-amber-50">
                <RefreshCw className="h-3 w-3 shrink-0" />
                Supersedes: <span className="font-medium">{msg.supersedesSubject}</span>
              </div>
            )}

            {/* Quarantine notice */}
            {isQuarantined && (
              <div className="flex items-center gap-2 px-3.5 py-2 text-xs text-red-700 border-b border-red-100 bg-red-50">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Quarantined — prompt injection detected. Not processed.
              </div>
            )}

            {/* Body */}
            <div className="px-3.5 py-3 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed font-sans bg-gray-50/50 max-h-96 overflow-y-auto">
              {msg.body}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function InboxThread({ vendorName, vendorCountry, vendorEmail, messages, defaultOpen }: Props) {
  const [open, setOpen] = useState(defaultOpen ?? false);

  const latestMsg = messages[messages.length - 1];
  const inboundCount  = messages.filter(m => m.direction === "inbound").length;
  const outboundCount = messages.filter(m => m.direction === "outbound").length;
  const hasQuarantined = messages.some(m => m.status === "QUARANTINED");
  const hasArtifacts = messages.some(m => m.artifacts.length > 0);

  return (
    <div className={cn(
      "border rounded-xl bg-white transition-all",
      hasQuarantined ? "border-red-200" : open ? "border-blue-200 shadow-sm" : "border-gray-200 hover:border-gray-300"
    )}>
      {/* Thread header */}
      <button
        className="w-full text-left px-4 py-3 flex items-center gap-3"
        onClick={() => setOpen(v => !v)}
      >
        <div className="h-9 w-9 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold shrink-0">
          {vendorName.slice(0, 2).toUpperCase()}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-gray-900">{vendorName}</span>
            {vendorCountry && <span className="text-xs text-gray-400">{vendorCountry}</span>}
            {hasQuarantined && (
              <Badge variant="error" className="text-[10px]">Quarantine flagged</Badge>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-400">
            <span>{vendorEmail}</span>
            <span>·</span>
            <span>{messages.length} message{messages.length !== 1 ? "s" : ""}</span>
            <span>({inboundCount} received, {outboundCount} sent)</span>
            {hasArtifacts && <Paperclip className="h-3 w-3" />}
            {latestMsg && <span>· Last: {fmtDate(new Date(latestMsg.timestamp))}</span>}
          </div>
        </div>

        <div className="shrink-0 text-gray-400">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </div>
      </button>

      {/* Conversation */}
      {open && (
        <div className="px-4 pb-4 border-t border-gray-100">
          <div className="flex flex-col gap-3 mt-3">
            {messages
              .slice()
              .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
              .map(msg => (
                <MessageBubble key={msg.id} msg={msg} />
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
