import { NextRequest, NextResponse } from "next/server";
import type OpenAI from "openai";
import { db } from "@/lib/db";
import { chatWithFallback } from "@/lib/llm/chatWithFallback";
import { executeQuery, type StructuredQuery } from "@/lib/analyst/executor";
import { log } from "@/lib/audit/log";

const ANALYST_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "coverage_summary",
      description:
        "Get how many lines each vendor has quoted out of the total. Use when asked about coverage, response rate, who quoted, or who responded.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "exception_summary",
      description:
        "Summarize open exceptions, flags, and data quality issues in the quotes (illegible, currency inference, outliers, injection attempts, etc).",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "cheapest_per_line",
      description:
        "Find the cheapest vendor for each line item, with per-line landed cost and quote count.",
      parameters: {
        type: "object",
        properties: {
          vendorId: {
            type: "string",
            description: "Optional: restrict results to a specific vendor ID",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "vendor_comparison",
      description:
        "Compare all vendors side-by-side: total landed cost, quoted lines count, average confidence.",
      parameters: {
        type: "object",
        properties: {
          rfxLineId: {
            type: "string",
            description: "Optional: narrow comparison to a single line item ID",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "total_landed",
      description:
        "Calculate the total landed cost for this RFQ using the cheapest-per-line strategy (sum of minimum landed cost per line).",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
];

// If the model answers without calling a tool but the question clearly needs
// data, re-prompt once with tool_choice forced to "required". Llama-class
// models occasionally skip tool calls on ambiguous phrasing; Claude rarely does.
const TOOL_INTENT_KEYWORDS = /\b(cheap|cheapest|expensive|compare|comparison|total|cost|price|coverage|quoted|responded|exception|flag|issue|risk|outlier)\b/i;

export async function POST(req: NextRequest) {
  const { eventId, question } = (await req.json()) as {
    eventId: string;
    question: string;
  };

  if (!eventId || !question?.trim()) {
    return NextResponse.json(
      { error: "eventId and question required" },
      { status: 400 }
    );
  }

  const event = await db.rfxEvent.findUnique({ where: { id: eventId } });
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const systemPrompt = `You are an RFx analyst assistant for Aerchain, a B2B procurement platform.
You help procurement teams analyse vendor quotes for the RFQ event "${event.title}" (category: ${event.category}, delivery: ${event.deliveryLocation}, currency: ${event.currency}).

Use the provided tools to fetch structured data from the database, then give a clear, concise, and actionable answer.

CRITICAL RULE: Never perform arithmetic yourself. All numbers, totals, percentages, and rankings come exclusively from the tools. You only interpret, contextualise, and recommend action.

When answering:
- Lead with the most important insight or answer
- Highlight risks or anomalies worth the buyer's attention
- Keep the tone professional but direct — this is a procurement decision tool`;

  const baseMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: question },
  ];

  let narrative = "";
  let queryResult: Record<string, unknown> = {};
  let structuredQuery: StructuredQuery = { type: "vendor_comparison" };

  try {
    // Turn 1: model chooses which tool to call. chatWithFallback tries every
    // configured provider (Groq, Gemini, OpenRouter, Requesty, BazaarLink —
    // whichever have keys set) in order, moving to the next on any failure.
    let firstResult = await chatWithFallback(
      { max_tokens: 1024, tools: ANALYST_TOOLS, tool_choice: "auto", messages: baseMessages },
      eventId
    );

    // We only ever register function-type tools, so any tool call the model
    // returns will be a function call — narrow the union type to reflect that.
    function firstFunctionCall(
      resp: OpenAI.Chat.Completions.ChatCompletion
    ): OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall | undefined {
      return resp.choices[0]?.message?.tool_calls?.find(
        (tc): tc is OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall => tc.type === "function"
      );
    }

    let toolCall = firstFunctionCall(firstResult.response);

    // Retry with a forced tool call if the model skipped one on an intent-bearing question.
    if (!toolCall && TOOL_INTENT_KEYWORDS.test(question)) {
      firstResult = await chatWithFallback(
        { max_tokens: 1024, tools: ANALYST_TOOLS, tool_choice: "required", messages: baseMessages },
        eventId
      );
      toolCall = firstFunctionCall(firstResult.response);
    }

    if (toolCall) {
      let toolInput: Record<string, unknown> = {};
      try {
        toolInput = JSON.parse(toolCall.function.arguments || "{}");
      } catch {
        // malformed arguments — proceed with empty input
      }
      structuredQuery = {
        type: toolCall.function.name as StructuredQuery["type"],
        ...toolInput,
      } as StructuredQuery;

      // Execute deterministically — no LLM arithmetic
      queryResult = await executeQuery(eventId, structuredQuery);

      // Turn 2: model narrates the result. No `tools` here — the model already
      // has the data it needs via the tool_result message, and offering tools
      // again lets it choose another tool call instead of returning text,
      // leaving `content` empty and silently falling back to a raw JSON dump.
      const secondResult = await chatWithFallback(
        {
          max_tokens: 1024,
          messages: [
            ...baseMessages,
            firstResult.response.choices[0].message,
            {
              role: "tool",
              tool_call_id: toolCall.id,
              content: JSON.stringify(queryResult),
            },
          ],
        },
        eventId
      );

      narrative = secondResult.response.choices[0]?.message?.content ?? JSON.stringify(queryResult, null, 2);
    } else {
      // Model answered directly (no tool needed, e.g. a general question)
      narrative = firstResult.response.choices[0]?.message?.content ?? "No result returned.";
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Analyst query failed — no LLM provider is currently reachable" },
      { status: 502 }
    );
  }

  const analysis = await db.analysis.create({
    data: {
      eventId,
      question,
      structuredQuery: JSON.stringify(structuredQuery),
      result: JSON.stringify(queryResult),
      modelVersion: "multi-provider",
      promptVersion: "v4-fallback",
    },
  });

  await log({
    eventId,
    actor: "buyer",
    action: "analyst.query",
    payload: { question, queryType: structuredQuery.type, analysisId: analysis.id },
  });

  return NextResponse.json({
    narrative,
    result: queryResult,
    structuredQuery,
    analysisId: analysis.id,
  });
}
