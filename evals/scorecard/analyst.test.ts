/**
 * Tier 2 — analyst tool-selection accuracy and arithmetic integrity.
 * Requires GROQ_API_KEY AND a running dev server (`npm run dev`) on
 * localhost:3000, since app/api/analyst/route.ts is a Next.js route handler,
 * not a plain importable function. If the server isn't reachable, this file
 * records nothing (rather than false-failing the suite) and says so loudly —
 * run `npm run dev` alongside `npm run test:llm` to actually exercise it.
 */
import { describe, it, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { recordResult, assertThresholds } from "./report";

const BASE_URL = process.env.ANALYST_TEST_BASE_URL ?? "http://localhost:3000";
const EVENT_ID = "demo-event-001";

const QUESTION_EXPECTATIONS: Array<{ question: string; expectedType: string }> = [
  { question: "Who has the cheapest price per line?", expectedType: "cheapest_per_line" },
  { question: "Show me the vendor coverage summary", expectedType: "coverage_summary" },
  { question: "Compare all vendors side by side", expectedType: "vendor_comparison" },
  { question: "Summarise the open exceptions", expectedType: "exception_summary" },
  { question: "What's the total landed cost for this RFQ?", expectedType: "total_landed" },
  { question: "Which vendor is cheapest overall?", expectedType: "cheapest_per_line" },
  { question: "What issues or flags should I worry about?", expectedType: "exception_summary" },
  { question: "How many lines has each vendor quoted?", expectedType: "coverage_summary" },
];

let serverReachable = false;

beforeAll(async () => {
  try {
    const event = await db.rfxEvent.findUnique({ where: { id: EVENT_ID } });
    if (!event) {
      console.warn(`\n[analyst scorecard] Event "${EVENT_ID}" not found — run npm run demo:seed first. Skipping.\n`);
      return;
    }
    // A plain GET that never calls an LLM — just checking the dev server is
    // up. Reachability and "does the analyst route actually work" are
    // deliberately separate checks; the latter can take several seconds for
    // a real two-turn LLM call and shouldn't be conflated with a dead server.
    const res = await fetch(`${BASE_URL}/api/events`, { signal: AbortSignal.timeout(5000) });
    serverReachable = res.status < 500;
  } catch {
    console.warn(`\n[analyst scorecard] Dev server not reachable at ${BASE_URL} — run \`npm run dev\` alongside this suite to exercise it. Skipping.\n`);
  }
});

afterAll(() => {
  if (serverReachable) assertThresholds();
});

describe("Analyst tool-selection accuracy", () => {
  it("selects the correct tool for a representative question set", async () => {
    if (!serverReachable) return;

    // Run concurrently — 8 sequential real LLM round-trips (with occasional
    // provider fallback retries) can comfortably exceed a couple of minutes;
    // concurrent requests are also more representative of real usage.
    const outcomes = await Promise.all(
      QUESTION_EXPECTATIONS.map(async ({ question, expectedType }) => {
        const res = await fetch(`${BASE_URL}/api/analyst`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventId: EVENT_ID, question }),
        });
        const data = await res.json() as { structuredQuery?: { type: string } };
        return data.structuredQuery?.type === expectedType;
      })
    );
    const correct = outcomes.filter(Boolean).length;
    recordResult({
      parser: "analyst tool selection",
      totalChecks: QUESTION_EXPECTATIONS.length,
      correctChecks: correct,
      threshold: 0.85,
    });
  }, 180000);
});

describe("Analyst arithmetic integrity", () => {
  it("every number the model narrates for a coverage question is present in the executor's own result", async () => {
    if (!serverReachable) return;

    const eventRes = await fetch(`${BASE_URL}/api/events`);
    const events = await eventRes.json() as Array<{ id: string; title: string; category: string }>;
    const event = events.find(e => e.id === EVENT_ID);

    const res = await fetch(`${BASE_URL}/api/analyst`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: EVENT_ID, question: "Show me the vendor coverage summary" }),
    });
    const data = await res.json() as { narrative: string; result: Record<string, unknown> };

    // Numbers the model is legitimately entitled to cite: anything in the
    // executor's structured result (percentages, counts — never invented),
    // plus contextual facts it was given directly in the system prompt (the
    // event title/category, which routinely contain things like "Q3 2025").
    // Markdown list markers ("1. ", "2. ") are stripped before extraction —
    // they're formatting, not claims, and would otherwise register as
    // "ungrounded numbers" for reasons that have nothing to do with arithmetic.
    const allowedSource = JSON.stringify(data.result) + " " + (event ? `${event.title} ${event.category}` : "");
    const resultNumbers = new Set(
      allowedSource.match(/\d+(\.\d+)?/g)?.map(n => n.replace(/\.0$/, "")) ?? []
    );
    const narrativeNoListMarkers = data.narrative.replace(/^\s*\d+[.)]\s+/gm, "");
    const narrativeNumbers = narrativeNoListMarkers.match(/\d+(\.\d+)?/g)?.map(n => n.replace(/\.0$/, "")) ?? [];

    const grounded = narrativeNumbers.filter(n => resultNumbers.has(n));
    recordResult({
      parser: "analyst arithmetic integrity",
      totalChecks: narrativeNumbers.length || 1,
      correctChecks: narrativeNumbers.length === 0 ? 1 : grounded.length,
      threshold: 0.8,
      notes: [`narrative numbers: ${narrativeNumbers.join(",")}`],
    });
  }, 60000);
});
