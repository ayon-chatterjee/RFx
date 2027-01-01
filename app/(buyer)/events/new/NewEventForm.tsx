"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Sparkles, Trash2, Plus, AlertTriangle } from "lucide-react";

interface DraftLine {
  description: string;
  quantity: number;
  uom: string;
  hsCode: string | null;
}

interface DraftQuestion {
  text: string;
  answerType: string;
  isGate: boolean;
}

export default function NewEventForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    title: "",
    category: "",
    deliveryLocation: "",
    needByDate: "",
    currency: "INR",
  });

  // AI-assist state — drafts a starting point the buyer reviews and edits.
  // Nothing here is saved until "Create event" is pressed.
  const [description, setDescription] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);

  function set(k: string, v: string) {
    setForm(f => ({ ...f, [k]: v }));
  }

  async function draftWithAI() {
    if (!description.trim() || drafting) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const res = await fetch("/api/events/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description }),
      });
      const data = await res.json() as { lines?: DraftLine[]; questions?: DraftQuestion[]; error?: string };
      if (!res.ok) { setDraftError(data.error ?? "Could not generate a draft"); return; }
      setLines(data.lines ?? []);
      setQuestions(data.questions ?? []);
    } catch {
      setDraftError("Network error — try again");
    } finally {
      setDrafting(false);
    }
  }

  function updateLine(i: number, patch: Partial<DraftLine>) {
    setLines(ls => ls.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  }
  function removeLine(i: number) {
    setLines(ls => ls.filter((_, idx) => idx !== i));
  }
  function addLine() {
    setLines(ls => [...ls, { description: "", quantity: 1, uom: "PCS", hsCode: null }]);
  }

  function updateQuestion(i: number, patch: Partial<DraftQuestion>) {
    setQuestions(qs => qs.map((q, idx) => idx === i ? { ...q, ...patch } : q));
  }
  function removeQuestion(i: number) {
    setQuestions(qs => qs.filter((_, idx) => idx !== i));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, lines, questions }),
      });
      const data = await res.json() as { id?: string; error?: string };
      if (!res.ok) { setError(data.error ?? "Failed to create event"); return; }
      router.push(`/events/${data.id}/rfx`);
    } catch {
      setError("Network error — try again");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {/* AI-assist */}
      <div className="flex flex-col gap-2 bg-blue-50/50 border border-blue-100 rounded-lg p-4">
        <label className="text-sm font-medium text-gray-700 flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-blue-500" />
          Describe your requirement (optional)
        </label>
        <Textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="e.g. We need 30 line items of corrugated packaging materials for our Mumbai warehouse — boxes, tape, bubble wrap, stretch film, pallets…"
          className="h-20 text-sm bg-white"
        />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!description.trim() || drafting}
            onClick={draftWithAI}
            className="border-blue-300 text-blue-700 hover:bg-blue-100"
          >
            {drafting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
            Draft line items &amp; questionnaire
          </Button>
          <span className="text-xs text-gray-400">You&apos;ll review and edit everything below before creating the event</span>
        </div>
        {draftError && (
          <p className="text-xs text-red-600 flex items-center gap-1"><AlertTriangle className="h-3 w-3" /> {draftError}</p>
        )}
      </div>

      {/* Base fields */}
      <div className="flex flex-col gap-5 bg-white border rounded-lg p-6">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-gray-700">Event title *</label>
          <Input
            value={form.title}
            onChange={e => set("title", e.target.value)}
            placeholder="e.g. Q3 Packaging Materials Procurement"
            required
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-gray-700">Category *</label>
          <Input
            value={form.category}
            onChange={e => set("category", e.target.value)}
            placeholder="e.g. Packaging, Electronics, Chemicals"
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-gray-700">Delivery location *</label>
            <Input
              value={form.deliveryLocation}
              onChange={e => set("deliveryLocation", e.target.value)}
              placeholder="e.g. Mumbai, India"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-gray-700">Currency</label>
            <select
              value={form.currency}
              onChange={e => set("currency", e.target.value)}
              className="h-9 px-3 rounded-md border border-gray-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="INR">INR</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-gray-700">Need-by date *</label>
          <Input
            type="date"
            value={form.needByDate}
            onChange={e => set("needByDate", e.target.value)}
            required
          />
        </div>
      </div>

      {/* Editable draft line items */}
      {lines.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-gray-700">Line items ({lines.length})</h3>
            <button type="button" onClick={addLine} className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
              <Plus className="h-3 w-3" /> Add line
            </button>
          </div>
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b text-xs text-gray-500">
                  <th className="text-left px-3 py-2 font-medium w-10">#</th>
                  <th className="text-left px-3 py-2 font-medium">Description</th>
                  <th className="text-left px-3 py-2 font-medium w-24">Qty</th>
                  <th className="text-left px-3 py-2 font-medium w-24">UoM</th>
                  <th className="text-left px-3 py-2 font-medium w-28">HS code</th>
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="px-3 py-1.5 text-xs text-gray-400 font-mono">{i + 1}</td>
                    <td className="px-3 py-1.5">
                      <input
                        value={l.description}
                        onChange={e => updateLine(i, { description: e.target.value })}
                        className="w-full text-sm outline-none bg-transparent"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        type="number"
                        value={l.quantity}
                        onChange={e => updateLine(i, { quantity: Number(e.target.value) })}
                        className="w-full text-sm outline-none bg-transparent font-mono"
                        min={0}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        value={l.uom}
                        onChange={e => updateLine(i, { uom: e.target.value.toUpperCase() })}
                        className="w-full text-sm outline-none bg-transparent font-mono uppercase"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        value={l.hsCode ?? ""}
                        onChange={e => updateLine(i, { hsCode: e.target.value || null })}
                        className="w-full text-sm outline-none bg-transparent font-mono text-gray-500"
                        placeholder="optional"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <button type="button" onClick={() => removeLine(i)} className="text-gray-300 hover:text-red-500">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Editable draft questionnaire */}
      {questions.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-gray-700">Supplier questionnaire ({questions.length})</h3>
          <div className="flex flex-col gap-2">
            {questions.map((q, i) => (
              <div key={i} className="flex items-center gap-2 border rounded-lg px-3 py-2 bg-white">
                <input
                  value={q.text}
                  onChange={e => updateQuestion(i, { text: e.target.value })}
                  className="flex-1 text-sm outline-none bg-transparent"
                />
                <select
                  value={q.answerType}
                  onChange={e => updateQuestion(i, { answerType: e.target.value })}
                  className="text-xs border rounded px-1.5 py-1 bg-white"
                >
                  <option value="YES_NO">YES_NO</option>
                  <option value="PERCENTAGE">PERCENTAGE</option>
                  <option value="TEXT">TEXT</option>
                  <option value="NUMBER">NUMBER</option>
                </select>
                <label className="flex items-center gap-1 text-xs text-gray-500 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={q.isGate}
                    onChange={e => updateQuestion(i, { isGate: e.target.checked })}
                    className="h-3 w-3 accent-amber-500"
                  />
                  Gate
                </label>
                <button type="button" onClick={() => removeQuestion(i)} className="text-gray-300 hover:text-red-500">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <p className="text-sm text-red-600 bg-red-50 rounded px-3 py-2">{error}</p>
      )}

      <div className="flex gap-3 pt-2">
        <Button type="submit" disabled={loading}>
          {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Create event
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
