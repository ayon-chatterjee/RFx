/**
 * lib/llm/parseJson.ts's repair-retry logic, tested against a mocked OpenAI
 * client — no network call is ever made. Llama-class models are noticeably
 * less reliable than Claude at strict JSON output, so this contract is
 * exercised directly rather than trusted to "usually work."
 */
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import type OpenAI from "openai";
import { llmJson } from "@/lib/llm/parseJson";
import type { LLMProvider } from "@/lib/llm/client";

function mockClient(responses: string[]): OpenAI {
  let call = 0;
  const create = vi.fn(async () => {
    const content = responses[Math.min(call, responses.length - 1)];
    call++;
    return {
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    };
  });
  return { chat: { completions: { create } } } as unknown as OpenAI;
}

describe("llmJson repair chain", () => {
  it("parses a clean JSON response with no repair needed", async () => {
    const client = mockClient([JSON.stringify({ foo: "bar" })]);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ foo: "bar" });
  });

  it("strips markdown code fences before parsing", async () => {
    const client = mockClient(["```json\n" + JSON.stringify({ foo: "bar" }) + "\n```"]);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ foo: "bar" });
  });

  it("strips a trailing comma before a closing brace", async () => {
    const client = mockClient(['{"foo": "bar",}']);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ foo: "bar" });
  });

  it("strips a trailing comma before a closing bracket inside an array", async () => {
    const client = mockClient(['{"items": [1, 2, 3,]}']);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ items: [1, 2, 3] });
  });

  it("extracts a JSON object embedded in surrounding prose", async () => {
    const client = mockClient(['Sure, here is the data: {"foo": "bar"} — let me know if you need more.']);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ foo: "bar" });
  });

  it("retries once when the first response is invalid JSON, then succeeds", async () => {
    const client = mockClient(["not json at all", JSON.stringify({ foo: "bar" })]);
    const { data } = await llmJson({ client, model: "test", userContent: "hi" });
    expect(data).toEqual({ foo: "bar" });
    expect((client.chat.completions.create as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
  });

  it("throws with a clear message after exhausting all retries on unparseable output", async () => {
    const client = mockClient(["not json", "still not json", "nope"]);
    await expect(
      llmJson({ client, model: "test", userContent: "hi", maxRetries: 2 })
    ).rejects.toThrow(/exhausted/);
  });

  it("retries when the response is valid JSON but fails schema validation", async () => {
    const schema = z.object({ count: z.number() });
    const client = mockClient([
      JSON.stringify({ count: "not a number" }),
      JSON.stringify({ count: 5 }),
    ]);
    const { data } = await llmJson({ client, model: "test", userContent: "hi", schema });
    expect(data.count).toBe(5);
  });

  it("records token usage from the response on every call", async () => {
    const client = mockClient([JSON.stringify({ ok: true })]);
    await llmJson({ client, model: "test-model", userContent: "hi", eventId: "usage-test-event" });
    const { getEventSpend } = await import("@/lib/guardrails/costCap");
    expect(getEventSpend("usage-test-event")).toBeGreaterThan(0);
  });
});

describe("Provider configuration", () => {
  it("the Groq provider slot reads LLM_BASE_URL from the environment (e.g. to point at Ollama)", async () => {
    const originalUrl = process.env.LLM_BASE_URL;
    const originalKey = process.env.GROQ_API_KEY;
    process.env.LLM_BASE_URL = "http://localhost:11434/v1"; // e.g. Ollama
    process.env.GROQ_API_KEY = "ollama"; // Ollama ignores the key value but one must be set to enter the chain
    vi.resetModules();
    const { getProviderChain } = await import("@/lib/llm/client");
    const chain = getProviderChain();
    const groq = chain.find(c => c.provider.id === "groq");
    expect(groq?.provider.baseURL).toBe("http://localhost:11434/v1");
    process.env.LLM_BASE_URL = originalUrl;
    process.env.GROQ_API_KEY = originalKey;
    vi.resetModules();
  });

  it("getProviderChain only includes providers with an API key configured", async () => {
    const originalKey = process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEY;
    vi.resetModules();
    const { getProviderChain } = await import("@/lib/llm/client");
    const chain = getProviderChain();
    expect(chain.find(c => c.provider.id === "groq")).toBeUndefined();
    process.env.GROQ_API_KEY = originalKey;
    vi.resetModules();
  });
});

describe("Multi-provider auto-switch (llmJsonWithFallback)", () => {
  function fakeProvider(id: string, responses: string[] | "throw"): { provider: LLMProvider; client: OpenAI } {
    const create = vi.fn(async () => {
      if (responses === "throw") throw new Error(`${id}: 401 Invalid API Key`);
      return {
        choices: [{ message: { content: responses[0] } }],
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      };
    });
    return {
      provider: { id, apiKey: "x", baseURL: `https://${id}.example`, model: `${id}-model`, visionModel: `${id}-model` },
      client: { chat: { completions: { create } } } as unknown as OpenAI,
    };
  }

  it("moves to the next provider when the first one fails, and succeeds", async () => {
    vi.resetModules();
    vi.doMock("@/lib/llm/client", () => ({
      getProviderChain: () => [
        fakeProvider("dead-provider", "throw"),
        fakeProvider("working-provider", [JSON.stringify({ ok: true })]),
      ],
    }));
    const { llmJsonWithFallback } = await import("@/lib/llm/parseJson");
    const { data } = await llmJsonWithFallback({ userContent: "hi" });
    expect(data).toEqual({ ok: true });
    vi.doUnmock("@/lib/llm/client");
    vi.resetModules();
  });

  it("throws a combined error naming every provider when all of them fail", async () => {
    vi.resetModules();
    vi.doMock("@/lib/llm/client", () => ({
      getProviderChain: () => [
        fakeProvider("provider-a", "throw"),
        fakeProvider("provider-b", "throw"),
      ],
    }));
    const { llmJsonWithFallback } = await import("@/lib/llm/parseJson");
    await expect(llmJsonWithFallback({ userContent: "hi" })).rejects.toThrow(/provider-a[\s\S]*provider-b/);
    vi.doUnmock("@/lib/llm/client");
    vi.resetModules();
  });

  it("throws a clear, actionable error when no provider is configured at all", async () => {
    vi.resetModules();
    vi.doMock("@/lib/llm/client", () => ({ getProviderChain: () => [] }));
    const { llmJsonWithFallback } = await import("@/lib/llm/parseJson");
    await expect(llmJsonWithFallback({ userContent: "hi" })).rejects.toThrow(/No LLM provider configured/);
    vi.doUnmock("@/lib/llm/client");
    vi.resetModules();
  });
});
