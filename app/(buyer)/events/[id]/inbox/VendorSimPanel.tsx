"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Send, ChevronDown } from "lucide-react";

interface Vendor { id: string; name: string; contactEmail: string; }

export default function VendorSimPanel({ vendors, eventId }: { vendors: Vendor[]; eventId: string }) {
  const [vendorId, setVendorId]   = useState(vendors[0]?.id ?? "");
  const [mode, setMode]           = useState<"vendor" | "buyer">("vendor");
  const [body, setBody]           = useState("");
  const [subject, setSubject]     = useState("");
  const [sending, setSending]     = useState(false);
  const [sent, setSent]           = useState<string | null>(null);

  const selectedVendor = vendors.find(v => v.id === vendorId);

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    setSent(null);
    try {
      const url    = mode === "vendor"
        ? `/api/events/${eventId}/vendor-sim`
        : `/api/events/${eventId}/outbound`;
      const res    = await fetch(url, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ vendorId, body, subject: subject || undefined }),
      });
      if (res.ok) {
        setSent(mode === "vendor" ? "Message received as vendor." : "Reply sent.");
        setBody("");
        setSubject("");
        // Reload to show new message in thread
        setTimeout(() => window.location.reload(), 600);
      } else {
        setSent("Error sending message.");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="border rounded-lg bg-white p-4 flex flex-col gap-3 h-fit sticky top-4">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-gray-800 text-sm">Testing: Simulate Message</span>
        <Badge variant="secondary" className="text-[10px]">dev</Badge>
      </div>

      {/* Mode toggle */}
      <div className="flex rounded-lg border overflow-hidden text-xs">
        <button
          className={`flex-1 py-1.5 font-medium transition-colors ${mode === "vendor" ? "bg-gray-800 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
          onClick={() => setMode("vendor")}
        >
          Vendor → Buyer
        </button>
        <button
          className={`flex-1 py-1.5 font-medium transition-colors ${mode === "buyer" ? "bg-gray-800 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
          onClick={() => setMode("buyer")}
        >
          Buyer → Vendor
        </button>
      </div>

      {/* Vendor selector */}
      <div>
        <label className="text-xs font-medium text-gray-600 mb-1 block">
          {mode === "vendor" ? "Sending as:" : "Send to:"}
        </label>
        <div className="relative">
          <select
            value={vendorId}
            onChange={e => setVendorId(e.target.value)}
            className="w-full text-sm border rounded-md px-3 py-2 pr-8 appearance-none bg-white focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            {vendors.map(v => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <ChevronDown className="absolute right-2 top-2.5 h-4 w-4 text-gray-400 pointer-events-none" />
        </div>
        {selectedVendor && (
          <p className="text-[11px] text-gray-400 mt-0.5">{selectedVendor.contactEmail}</p>
        )}
      </div>

      {/* Subject */}
      <div>
        <label className="text-xs font-medium text-gray-600 mb-1 block">Subject (optional)</label>
        <input
          type="text"
          value={subject}
          onChange={e => setSubject(e.target.value)}
          placeholder="Auto-generated if blank"
          className="w-full text-sm border rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-200"
        />
      </div>

      {/* Body */}
      <div>
        <label className="text-xs font-medium text-gray-600 mb-1 block">Message body</label>
        <Textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          placeholder={mode === "vendor"
            ? "Type the vendor's response here…"
            : "Type your reply to the vendor…"}
          className="h-40 text-sm resize-none"
        />
      </div>

      <Button size="sm" disabled={!body.trim() || sending} onClick={send} className="flex items-center gap-2">
        <Send className="h-3.5 w-3.5" />
        {sending ? "Sending…" : mode === "vendor" ? "Receive as vendor" : "Send reply"}
      </Button>

      {sent && (
        <p className="text-xs text-green-600 font-medium">{sent}</p>
      )}

      <p className="text-[10px] text-gray-400 leading-relaxed">
        {mode === "vendor"
          ? "Creates an inbound message attributed to the selected vendor. Useful for testing extraction and threading."
          : "Creates an outbound reply from your team to the vendor. Both types appear in the thread view."}
      </p>
    </div>
  );
}
