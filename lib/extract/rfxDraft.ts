/**
 * Drafts RFx line items and a supplier questionnaire from a buyer's free-text
 * description. The LLM only proposes a starting point — the buyer reviews and
 * edits every row before anything is saved; nothing here writes to the DB.
 */
import { createLLMClient, MODEL_TEXT } from "@/lib/llm/client";
import { llmJson } from "@/lib/llm/parseJson";

export interface DraftLine {
  description: string;
  quantity: number;
  uom: string;
  hsCode: string | null;
}

export interface DraftQuestion {
  text: string;
  answerType: "YES_NO" | "PERCENTAGE" | "TEXT" | "NUMBER";
  isGate: boolean;
}

export interface RfxDraft {
  lines: DraftLine[];
  questions: DraftQuestion[];
}

export async function draftRfxFromDescription(description: string): Promise<RfxDraft> {
  const client = createLLMClient();

  const systemPrompt = `You help a procurement buyer turn a free-text requirement into a starting-point RFx: a list of line items and a short supplier-qualification questionnaire. This is a DRAFT the buyer will review and edit — approximate reasonable line items rather than refusing to answer. Always respond with a single JSON object and nothing else.`;

  const prompt = `Buyer's requirement, in their own words:
"""
${description.slice(0, 3000)}
"""

Return JSON:
{
  "lines": [
    { "description": string, "quantity": number, "uom": string, "hs_code": string | null }
  ],
  "questions": [
    { "text": string, "answer_type": "YES_NO" | "PERCENTAGE" | "TEXT" | "NUMBER", "is_gate": boolean }
  ]
}

Rules:
- Break the requirement into distinct, orderable line items (typically 3-15 for a short description) — don't collapse everything into one line
- uom should be a standard short unit code (PCS, KG, ROLL, MTR, SET, etc.)
- quantity should be a reasonable placeholder if not stated — the buyer will correct it
- Propose 3-5 supplier-qualification questions relevant to the category (certifications, compliance, delivery capability). Mark at most 2 as gate questions (is_gate: true) — questions that would disqualify a vendor outright, like a required certification
- Do not invent an HS code you are not reasonably confident about — use null rather than guessing`;

  const { data } = await llmJson<{ lines: Array<Record<string, unknown>>; questions: Array<Record<string, unknown>> }>({
    client,
    model: MODEL_TEXT,
    systemPrompt,
    userContent: prompt,
  });

  const lines: DraftLine[] = (data.lines ?? []).map(l => ({
    description: String(l.description ?? "").trim(),
    quantity: typeof l.quantity === "number" && l.quantity > 0 ? l.quantity : 1,
    uom: String(l.uom ?? "PCS").toUpperCase().slice(0, 10),
    hsCode: l.hs_code ? String(l.hs_code) : null,
  })).filter(l => l.description.length > 0);

  const questions: DraftQuestion[] = (data.questions ?? []).map(q => ({
    text: String(q.text ?? "").trim(),
    answerType: (["YES_NO", "PERCENTAGE", "TEXT", "NUMBER"].includes(String(q.answer_type))
      ? q.answer_type
      : "TEXT") as DraftQuestion["answerType"],
    isGate: Boolean(q.is_gate),
  })).filter(q => q.text.length > 0);

  return { lines, questions };
}
