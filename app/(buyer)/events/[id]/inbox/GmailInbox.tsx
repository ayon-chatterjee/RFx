"use client";
import { useState } from "react";
import {
  Mail, Paperclip, AlertTriangle, ChevronDown, ChevronUp,
  FileSpreadsheet, FileText, Image as ImageIcon, Download,
  RefreshCw, Building2, Send, Loader2,
} from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import type { ThreadMessage } from "./InboxThread";

interface Thread {
  vendor: { id: string; name: string; country: string | null; contactEmail: string };
  messages: ThreadMessage[];
}

interface Props {
  threads: Thread[];
  vendors: Array<{ id: string; name: string; contactEmail: string }>;
  eventId: string;
}

function ArtifactIcon({ mime }: { mime: string }) {
  if (mime.includes("sheet") || mime.includes("excel") || mime.includes("xlsx"))
    return <FileSpreadsheet className="h-3.5 w-3.5 text-green-600" />;
  if (mime.includes("pdf"))
    return <FileText className="h-3.5 w-3.5 text-red-500" />;
  if (mime.includes("image"))
    return <ImageIcon className="h-3.5 w-3.5 text-blue-500" />;
  return <FileText className="h-3.5 w-3.5 text-gray-400" />;
}

const STATUS_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "error"> = {
  PENDING:     "secondary",
  PROCESSING:  "warning",
  PROCESSED:   "success",
  QUARANTINED: "error",
};

function EmailCard({ msg, defaultOpen }: { msg: ThreadMessage; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const isInbound = msg.direction === "inbound";
  const isQuarantined = msg.status === "QUARANTINED";

  return (
    <div className={cn(
      "border-b border-gray-100 last:border-0 transition-colors",
      open ? "bg-white" : "hover:bg-gray-50/70"
    )}>
      {/* Email header row — always visible */}
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full text-left px-5 py-3 flex items-start gap-3"
      >
        {/* Sender avatar */}
        <div className={cn(
          "h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5",
          isInbound
            ? isQuarantined ? "bg-red-100 text-red-600" : "bg-blue-100 text-blue-700"
            : "bg-gray-200 text-gray-600"
        )}>
          {isInbound
            ? <Building2 className="h-3.5 w-3.5" />
            : <Mail className="h-3.5 w-3.5" />}
        </div>

        <div className="flex-1 min-w-0">
          {/* From + date */}
          <div className="flex items-center justify-between gap-2">
            <span className={cn(
              "text-sm font-medium truncate",
              isQuarantined ? "text-red-400 line-through" : "text-gray-900"
            )}>
              {msg.from}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {msg.artifacts.length > 0 && <Paperclip className="h-3.5 w-3.5 text-gray-400" />}
              <span className="text-xs text-gray-400">{fmtDate(new Date(msg.timestamp))}</span>
              {open ? <ChevronUp className="h-3.5 w-3.5 text-gray-400" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-400" />}
            </div>
          </div>

          {/* Subject + badges */}
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            <span className="text-xs text-gray-500 truncate">{msg.subject}</span>
            {msg.status && msg.status !== "PROCESSED" && (
              <Badge variant={STATUS_BADGE[msg.status] ?? "secondary"} className="text-[9px] px-1.5 py-0 shrink-0">
                {msg.status}
              </Badge>
            )}
            {msg.supersededBy && (
              <Badge variant="secondary" className="text-[9px] px-1.5 py-0 shrink-0">Superseded</Badge>
            )}
            {msg.supersedesSubject && (
              <Badge variant="warning" className="text-[9px] px-1.5 py-0 shrink-0 flex items-center gap-0.5">
                <RefreshCw className="h-2 w-2" /> Revision
              </Badge>
            )}
            {isQuarantined && (
              <Badge variant="error" className="text-[9px] px-1.5 py-0 shrink-0 flex items-center gap-0.5">
                <AlertTriangle className="h-2 w-2" /> Blocked
              </Badge>
            )}
          </div>

          {/* Body snippet when collapsed */}
          {!open && (
            <p className="text-xs text-gray-400 truncate mt-0.5">
              {msg.body.slice(0, 120)}
            </p>
          )}
        </div>
      </button>

      {/* Expanded body */}
      {open && (
        <div className="px-5 pb-4">
          {/* Quarantine notice */}
          {isQuarantined && (
            <div className="flex items-center gap-2 mb-3 text-xs text-red-700 border border-red-200 bg-red-50 rounded-lg px-3 py-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Quarantined — prompt injection detected. This message was not processed.
            </div>
          )}

          {/* Supersession notice */}
          {msg.supersedesSubject && (
            <div className="flex items-center gap-2 mb-3 text-xs text-amber-700 border border-amber-200 bg-amber-50 rounded-lg px-3 py-2">
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              This is a revision of: <span className="font-medium">{msg.supersedesSubject}</span>
            </div>
          )}

          {/* Full email body */}
          <div className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed border-l-2 border-gray-100 pl-4 py-1">
            {msg.body}
          </div>

          {/* Attachments */}
          {msg.artifacts.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
              {msg.artifacts.map(a => (
                <a
                  key={a.id}
                  href={`/api/artifacts/${a.id}/download`}
                  download
                  className="flex items-center gap-1.5 border rounded-lg px-3 py-1.5 text-xs bg-gray-50 hover:bg-blue-50 hover:border-blue-200 transition-colors group"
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
        </div>
      )}
    </div>
  );
}

function ComposePanel({
  eventId,
  vendorId,
  vendors,
}: {
  eventId: string;
  vendorId: string;
  vendors: Props["vendors"];
}) {
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  const [loading, setLoading] = useState(false);
  const vendor = vendors.find(v => v.id === vendorId);

  async function send() {
    if (!body.trim() || loading) return;
    setLoading(true);
    try {
      await fetch(`/api/events/${eventId}/outbound`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendorId, subject: subject || `Re: RFQ`, body }),
      });
      setBody("");
      setSubject("");
      window.location.reload();
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="p-4 bg-white border-t">
      <div className="border rounded-xl overflow-hidden shadow-sm">
        <div className="flex items-center gap-2 px-4 py-2.5 bg-gray-50 border-b">
          <span className="text-xs font-medium text-gray-500">Reply to</span>
          <span className="text-xs font-semibold text-gray-800">{vendor?.name ?? "Vendor"}</span>
          <span className="text-xs text-gray-400">&lt;{vendor?.contactEmail ?? ""}&gt;</span>
        </div>
        <div className="px-4 pt-2 border-b">
          <input
            value={subject}
            onChange={e => setSubject(e.target.value)}
            placeholder="Subject"
            className="w-full text-sm outline-none py-1.5 text-gray-700 placeholder-gray-400"
          />
        </div>
        <Textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          placeholder="Compose your reply…"
          className="border-0 rounded-none resize-none h-28 text-sm focus-visible:ring-0 shadow-none"
          disabled={loading}
        />
        <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t bg-gray-50">
          <Button
            size="sm"
            onClick={send}
            disabled={loading || !body.trim()}
            className="gap-1.5"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function GmailInbox({ threads, vendors, eventId }: Props) {
  const firstWithMessages = threads.find(t => t.messages.length > 0);
  const [selectedId, setSelectedId] = useState<string | null>(
    firstWithMessages?.vendor.id ?? threads[0]?.vendor.id ?? null
  );

  const selectedThread = threads.find(t => t.vendor.id === selectedId) ?? null;

  // Sort messages chronologically; auto-expand last message
  const sortedMessages = selectedThread
    ? [...selectedThread.messages].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      )
    : [];

  return (
    <div className="flex border rounded-xl overflow-hidden bg-white" style={{ height: "calc(100vh - 210px)", minHeight: 520 }}>
      {/* ── Left: thread list ─────────────────────────────────────────── */}
      <div className="w-72 shrink-0 border-r flex flex-col bg-gray-50/50">
        <div className="px-4 py-3 border-b bg-white">
          <h3 className="text-sm font-semibold text-gray-700">
            Inbox
            <span className="ml-2 text-xs font-normal text-gray-400">
              {threads.length} thread{threads.length !== 1 ? "s" : ""}
            </span>
          </h3>
        </div>

        <div className="flex-1 overflow-y-auto">
          {threads.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 gap-2">
              <Mail className="h-8 w-8 text-gray-300" />
              <p className="text-xs">No conversations yet</p>
            </div>
          ) : (
            threads.map(({ vendor, messages }) => {
              const latest = [...messages].sort(
                (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
              )[0];
              const hasQuarantined = messages.some(m => m.status === "QUARANTINED");
              const hasAttachments = messages.some(m => m.artifacts.length > 0);
              const isSelected = selectedId === vendor.id;
              const hasMessages = messages.length > 0;

              return (
                <button
                  key={vendor.id}
                  onClick={() => setSelectedId(vendor.id)}
                  className={cn(
                    "w-full text-left px-3 py-3.5 border-b border-gray-100 transition-colors",
                    isSelected
                      ? "bg-blue-50 border-l-[3px] border-l-blue-500"
                      : "hover:bg-white border-l-[3px] border-l-transparent"
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    {/* Vendor avatar */}
                    <div className={cn(
                      "h-9 w-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 mt-0.5",
                      hasQuarantined
                        ? "bg-red-400"
                        : "bg-gradient-to-br from-blue-500 to-indigo-600"
                    )}>
                      {vendor.name.slice(0, 2).toUpperCase()}
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* Name + timestamp */}
                      <div className="flex items-center justify-between gap-1">
                        <span className={cn(
                          "text-sm truncate",
                          hasMessages ? "font-semibold text-gray-900" : "font-medium text-gray-500"
                        )}>
                          {vendor.name}
                        </span>
                        {latest && (
                          <span className="text-[10px] text-gray-400 shrink-0 ml-1">
                            {fmtDate(new Date(latest.timestamp))}
                          </span>
                        )}
                      </div>

                      {/* Subject */}
                      <p className="text-xs text-gray-600 truncate mt-0.5">
                        {latest ? latest.subject : "No messages yet"}
                      </p>

                      {/* Snippet */}
                      <p className="text-xs text-gray-400 truncate mt-0.5 leading-snug">
                        {latest ? latest.body.slice(0, 70) : vendor.contactEmail}
                      </p>

                      {/* Meta icons */}
                      <div className="flex items-center gap-1.5 mt-1">
                        {hasQuarantined && <AlertTriangle className="h-3 w-3 text-red-400" />}
                        {hasAttachments && <Paperclip className="h-3 w-3 text-gray-400" />}
                        {messages.length > 0 && (
                          <span className="text-[10px] text-gray-400">
                            {messages.length} message{messages.length !== 1 ? "s" : ""}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* ── Right: thread detail ───────────────────────────────────────── */}
      {selectedThread ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Thread header */}
          <div className="px-5 py-3 border-b bg-white shrink-0">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold shrink-0">
                {selectedThread.vendor.name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <p className="font-semibold text-sm text-gray-900">{selectedThread.vendor.name}</p>
                <p className="text-xs text-gray-400">{selectedThread.vendor.contactEmail}</p>
              </div>
              <span className="ml-auto text-xs text-gray-400">
                {sortedMessages.length} message{sortedMessages.length !== 1 ? "s" : ""}
              </span>
            </div>
          </div>

          {/* Email list (scrollable) */}
          <div className="flex-1 overflow-y-auto">
            {sortedMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-gray-400 gap-2">
                <Mail className="h-8 w-8 text-gray-300" />
                <p className="text-sm">No messages in this thread yet</p>
              </div>
            ) : (
              sortedMessages.map((msg, i) => (
                <EmailCard
                  key={msg.id}
                  msg={msg}
                  defaultOpen={i === sortedMessages.length - 1}
                />
              ))
            )}
          </div>

          {/* Compose reply */}
          <ComposePanel
            eventId={eventId}
            vendorId={selectedThread.vendor.id}
            vendors={vendors}
          />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-gray-400">
          <div className="text-center">
            <Mail className="h-12 w-12 mx-auto mb-3 text-gray-200" />
            <p className="text-sm">Select a conversation to read</p>
          </div>
        </div>
      )}
    </div>
  );
}
