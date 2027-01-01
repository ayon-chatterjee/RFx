/**
 * Provider-failover wrapper for raw chat.completions.create calls — used by
 * the analyst route's tool-use turns, which need native tool-calling rather
 * than the JSON-object mode llmJson() targets. Same failover contract as
 * llmJsonWithFallback: try each configured provider in order, move on at
 * the first sign of trouble, throw only if every provider is down.
 */
import type OpenAI from "openai";
import { getProviderChain } from "./client";
import { recordUsage } from "./usage";

export type ChatParams = Omit<OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, "model">;

export interface ChatWithFallbackResult {
  response: OpenAI.Chat.Completions.ChatCompletion;
  /** The model that actually served this request — surfaced for logging/debugging. */
  providerId: string;
  model: string;
}

export async function chatWithFallback(params: ChatParams, eventId?: string): Promise<ChatWithFallbackResult> {
  const chain = getProviderChain();
  if (chain.length === 0) {
    throw new Error(
      "No LLM provider configured. Set at least one of: GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, REQUESTY_API_KEY, BAZAARLINK_API_KEY."
    );
  }

  const errors: string[] = [];
  for (const { provider, client } of chain) {
    try {
      const response = await client.chat.completions.create({ ...params, model: provider.model });
      recordUsage(eventId, response, provider.model);
      return { response, providerId: provider.id, model: provider.model };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${provider.id} (${provider.model}): ${msg}`);
      console.warn(`[llm] provider "${provider.id}" failed, trying next provider. Reason: ${msg}`);
    }
  }

  throw new Error(`All LLM providers failed:\n${errors.map(e => `  - ${e}`).join("\n")}`);
}
