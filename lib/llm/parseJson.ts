/**
 * Structured JSON completion helper shared by every LLM-backed parser and the
 * analyst route. Llama-class models via Groq are noticeably less reliable than
 * Claude at strict JSON output — this wraps every call with a repair chain and
 * one schema-validated retry before giving up.
 */
import type OpenAI from "openai";
import type { ZodType } from "zod";
import { recordUsage } from "./usage";
import { getProviderChain } from "./client";

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type ChatCompletion = OpenAI.Chat.Completions.ChatCompletion;

export interface LlmJsonOptions<T> {
  client: OpenAI;
  model: string;
  systemPrompt?: string;
  /** Text-only user content, or a multimodal content array (e.g. image + text). */
  userContent: string | OpenAI.Chat.Completions.ChatCompletionContentPart[];
  maxTokens?: number;
  maxRetries?: number;   // default 2 — total attempts = maxRetries + 1
  schema?: ZodType<T>;   // if provided, validates and retries on mismatch
  eventId?: string;      // threads token spend into the cost-cap guardrail
}

export interface LlmJsonResult<T> {
  data: T;
  response: ChatCompletion;
}

/** data:image/<type>;base64,<...> content block for OpenAI-compatible vision calls. */
export function imageContentPart(base64: string, mimeType: string): OpenAI.Chat.Completions.ChatCompletionContentPart {
  return { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } };
}

function stripCodeFence(text: string): string {
  const m = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  return m ? m[1] : text;
}

function stripTrailingCommas(text: string): string {
  return text.replace(/,(\s*[}\]])/g, "$1");
}

function extractJsonCandidate(text: string): string {
  let t = stripCodeFence(text.trim());
  // If there's leading/trailing prose around the JSON object, grab the outermost braces.
  const braceMatch = t.match(/(\{[\s\S]*\})/);
  if (braceMatch) t = braceMatch[1];
  return stripTrailingCommas(t);
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(extractJsonCandidate(text)) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function llmJson<T = Record<string, unknown>>(
  opts: LlmJsonOptions<T>
): Promise<LlmJsonResult<T>> {
  const maxRetries = opts.maxRetries ?? 2;
  const messages: ChatMessage[] = [];
  if (opts.systemPrompt) messages.push({ role: "system", content: opts.systemPrompt });
  messages.push({ role: "user", content: opts.userContent as never });

  let lastError = "";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let response: ChatCompletion;
    try {
      response = await opts.client.chat.completions.create({
        model: opts.model,
        max_tokens: opts.maxTokens ?? 4096,
        messages,
        response_format: { type: "json_object" },
      });
    } catch {
      // Some vision-model / json_object combinations are rejected — retry without the flag.
      response = await opts.client.chat.completions.create({
        model: opts.model,
        max_tokens: opts.maxTokens ?? 4096,
        messages,
      });
    }

    recordUsage(opts.eventId, response, opts.model);

    const text = response.choices[0]?.message?.content ?? "";
    const parsed = tryParse(text);

    if (!parsed.ok) {
      lastError = `JSON parse failed: ${parsed.error}`;
      messages.push({ role: "assistant", content: text });
      messages.push({ role: "user", content: `Your previous response was not valid JSON (${parsed.error}). Return corrected JSON only, no prose, no markdown fences.` });
      continue;
    }

    if (opts.schema) {
      const validated = opts.schema.safeParse(parsed.value);
      if (validated.success) {
        return { data: validated.data, response };
      }
      lastError = `Schema validation failed: ${validated.error.message}`;
      messages.push({ role: "assistant", content: text });
      messages.push({ role: "user", content: `Your previous JSON had this validation error: ${validated.error.message}. Return corrected JSON only.` });
      continue;
    }

    return { data: parsed.value as T, response };
  }

  throw new Error(`llmJson: exhausted ${maxRetries + 1} attempts. Last error: ${lastError}`);
}

export type LlmJsonFallbackOptions<T> = Omit<LlmJsonOptions<T>, "client" | "model"> & {
  /** Use each provider's vision-capable model instead of its text model. */
  useVisionModel?: boolean;
};

/**
 * Same as llmJson, but tries every configured provider in order (see
 * lib/llm/client.ts) and moves to the next on ANY failure — invalid key,
 * rate limit, quota exhausted, or a model that can't handle the request
 * (e.g. no vision support). Throws only if every provider fails, with every
 * provider's error included so a real outage is never mistaken for one
 * provider's transient hiccup.
 */
export async function llmJsonWithFallback<T = Record<string, unknown>>(
  opts: LlmJsonFallbackOptions<T>
): Promise<LlmJsonResult<T>> {
  const chain = getProviderChain();
  if (chain.length === 0) {
    throw new Error(
      "No LLM provider configured. Set at least one of: GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, REQUESTY_API_KEY, BAZAARLINK_API_KEY."
    );
  }

  const errors: string[] = [];
  for (const { provider, client } of chain) {
    const model = opts.useVisionModel ? provider.visionModel : provider.model;
    try {
      return await llmJson<T>({ ...opts, client, model });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${provider.id} (${model}): ${msg}`);
      console.warn(`[llm] provider "${provider.id}" failed, trying next provider. Reason: ${msg}`);
    }
  }

  throw new Error(`All LLM providers failed:\n${errors.map(e => `  - ${e}`).join("\n")}`);
}
