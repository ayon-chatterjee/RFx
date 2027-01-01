/**
 * Multi-provider LLM client with automatic failover. Every provider here is
 * OpenAI-compatible (Gemini via Google's compatibility shim), so the same
 * `openai` SDK client works across all of them — only baseURL/apiKey/model
 * differ. getProviderChain() returns every provider with a key configured,
 * in try-order; callers (see parseJson.ts, chatWithFallback.ts) move to the
 * next provider on ANY failure — auth, rate limit, quota, or a model that
 * doesn't support the request (e.g. no vision) — so the app keeps working
 * as long as at least one provider is healthy.
 */
import OpenAI from "openai";

export interface LLMProvider {
  id: string;
  apiKey: string;
  baseURL: string;
  model: string;       // text / tool-use model
  visionModel: string;  // vision-capable model (falls back to `model` if unset)
}

interface ProviderDef {
  id: string;
  envKey: string;
  baseURL: string;
  defaultModel: string;
  defaultVisionModel: string;
  modelEnvKey: string;
  visionModelEnvKey: string;
}

// Order = try-order. Reorder freely; nothing else depends on this sequence.
const PROVIDER_DEFS: ProviderDef[] = [
  {
    id: "groq",
    envKey: "GROQ_API_KEY",
    baseURL: process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    defaultVisionModel: "meta-llama/llama-4-scout-17b-16e-instruct",
    modelEnvKey: "MODEL_SMART",
    visionModelEnvKey: "MODEL_VISION",
  },
  {
    id: "gemini",
    envKey: "GEMINI_API_KEY",
    // Google's OpenAI-compatibility endpoint — same API key as native Gemini.
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    defaultModel: "gemini-3.6-flash",
    defaultVisionModel: "gemini-3.6-flash",
    modelEnvKey: "GEMINI_MODEL",
    visionModelEnvKey: "GEMINI_VISION_MODEL",
  },
  {
    id: "openrouter",
    envKey: "OPENROUTER_API_KEY",
    baseURL: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    defaultVisionModel: "openai/gpt-4o-mini",
    modelEnvKey: "OPENROUTER_MODEL",
    visionModelEnvKey: "OPENROUTER_VISION_MODEL",
  },
  {
    id: "requesty",
    envKey: "REQUESTY_API_KEY",
    baseURL: "https://router.requesty.ai/v1",
    defaultModel: "google/gemini-2.0-flash-exp",
    defaultVisionModel: "google/gemini-2.0-flash-exp",
    modelEnvKey: "REQUESTY_MODEL",
    visionModelEnvKey: "REQUESTY_VISION_MODEL",
  },
  {
    id: "bazaarlink",
    envKey: "BAZAARLINK_API_KEY",
    baseURL: "https://api.bazaarlink.ai/v1",
    defaultModel: "gpt-4o-mini",
    defaultVisionModel: "gpt-4o-mini",
    modelEnvKey: "BAZAARLINK_MODEL",
    visionModelEnvKey: "BAZAARLINK_VISION_MODEL",
  },
];

const clientCache = new Map<string, OpenAI>();

/** Every provider with an API key set, in try-order. Empty if none configured. */
export function getProviderChain(): Array<{ provider: LLMProvider; client: OpenAI }> {
  return PROVIDER_DEFS
    .filter(p => !!process.env[p.envKey])
    .map(p => {
      const apiKey = process.env[p.envKey]!;
      let client = clientCache.get(p.id);
      if (!client) {
        client = new OpenAI({ apiKey, baseURL: p.baseURL });
        clientCache.set(p.id, client);
      }
      return {
        provider: {
          id: p.id,
          apiKey,
          baseURL: p.baseURL,
          model: process.env[p.modelEnvKey] || p.defaultModel,
          visionModel: process.env[p.visionModelEnvKey] || process.env[p.modelEnvKey] || p.defaultVisionModel,
        },
        client,
      };
    });
}

// Back-compat single-provider accessors — used where a caller just needs
// *a* client (e.g. the analyst route's system prompt building), not the
// failover behaviour itself.
export function createLLMClient(): OpenAI {
  const chain = getProviderChain();
  if (chain.length === 0) {
    return new OpenAI({ apiKey: "no-key-set", baseURL: "https://api.groq.com/openai/v1" });
  }
  return chain[0].client;
}
export const MODEL_TEXT = process.env.MODEL_SMART ?? "llama-3.3-70b-versatile";
export const MODEL_VISION = process.env.MODEL_VISION ?? "meta-llama/llama-4-scout-17b-16e-instruct";
export const MODEL_FAST = process.env.MODEL_FAST ?? "llama-3.1-8b-instant";
