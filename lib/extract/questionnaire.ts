/**
 * Extracts vendor answers to the buyer's questionnaire from prose (an email
 * body). The LLM only reads and reports — it never decides pass/fail. Gate
 * evaluation is deterministic TypeScript (computeGateResult), matching the
 * project-wide rule that the model never performs judgment-bearing arithmetic
 * or decisions, only extraction.
 */
import { createLLMClient, MODEL_TEXT } from "@/lib/llm/client";
import { llmJson } from "@/lib/llm/parseJson";

export interface QuestionnaireQuestion {
  id: string;
  text: string;
  answerType: string;
  isGate: boolean;
  weight: number;
}

export interface QuestionnaireAnswer {
  questionId: string;
  /** Raw text as best understood — never coerced to a boolean here. */
  value: string;
  /** 0..1. Low confidence means the vendor's language didn't clearly resolve the question. */
  confidence: number;
  /** Verbatim snippet from the source text supporting this answer. */
  evidence: string;
  /** True when the vendor's answer doesn't unambiguously resolve the question. */
  isAmbiguous: boolean;
}

const CONFIDENT_THRESHOLD = 0.6;

export async function extractQuestionnaireAnswers(
  body: string,
  questions: QuestionnaireQuestion[],
  eventId?: string,
): Promise<QuestionnaireAnswer[]> {
  const client = createLLMClient();

  const systemPrompt = `You extract a vendor's answers to a buyer's supplier-qualification questionnaire from their email text. You never decide whether an answer is acceptable — you only report what the vendor actually said. Always respond with a single JSON object and nothing else.`;

  const prompt = `Questions:
${questions.map(q => `- [${q.id}] ${q.text} (expects: ${q.answerType})`).join("\n")}

Return JSON:
{
  "answers": [
    {
      "question_id": string,
      "value": string,        // the vendor's answer in their own words, or "NOT_ADDRESSED" if the email never mentions it
      "confidence": number,   // 0..1 — how clearly the vendor's text resolves this question. A hedge, a non-answer, a conditional, or vague language ("we maintain high standards", "not applicable under our exemption") is LOW confidence (< 0.5), even if the vendor sounds confident. Never round up a vague answer.
      "evidence": string,     // verbatim quote from the email supporting this value (max 200 chars)
      "is_ambiguous": boolean // true if a human would need to double-check this answer before relying on it
    }
  ]
}

Rules:
- Answer only from the text — never infer a certification the vendor didn't state
- A statement like "renewal in progress" or "not applicable under our exemption" is NOT a clear yes — mark it ambiguous with low confidence, don't round it to true or false
- If the question is never addressed at all, value = "NOT_ADDRESSED", confidence = 0, is_ambiguous = true

EMAIL TEXT:
${body.slice(0, 6000)}`;

  const { data } = await llmJson<{ answers: Array<Record<string, unknown>> }>({
    client,
    model: MODEL_TEXT,
    systemPrompt,
    userContent: prompt,
    eventId,
  });

  return (data.answers ?? []).map(a => ({
    questionId: String(a.question_id ?? ""),
    value: String(a.value ?? "NOT_ADDRESSED"),
    confidence: typeof a.confidence === "number" ? Math.min(1, Math.max(0, a.confidence)) : 0,
    evidence: String(a.evidence ?? ""),
    isAmbiguous: Boolean(a.is_ambiguous),
  }));
}

/**
 * Deterministic gate evaluation — no LLM involved.
 *   true  = every gate question resolved clearly YES
 *   false = at least one gate question resolved clearly NO
 *   null  = at least one gate question could not be clearly resolved (REVIEW)
 */
export function computeGateResult(
  answers: QuestionnaireAnswer[],
  questions: QuestionnaireQuestion[],
): boolean | null {
  const gateQuestions = questions.filter(q => q.isGate);
  if (gateQuestions.length === 0) return null;

  let anyReview = false;

  for (const q of gateQuestions) {
    const a = answers.find(x => x.questionId === q.id);
    if (!a || a.isAmbiguous || a.confidence < CONFIDENT_THRESHOLD || a.value === "NOT_ADDRESSED") {
      anyReview = true;
      continue;
    }
    const isYes = /^\s*(yes|true|certified|compliant)/i.test(a.value);
    if (!isYes) return false; // a clear "no" on any gate question is a hard fail
  }

  return anyReview ? null : true;
}
