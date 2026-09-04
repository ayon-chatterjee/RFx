/**
 * Guardrails that were previously dead code — outlier and cost-cap — tested
 * directly against their exported functions. Deterministic, no network.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { outlierGuardrail, type PriceCheck } from "@/lib/guardrails/outlier";
import { costCapGuardrail, recordTokenSpend, getEventSpend } from "@/lib/guardrails/costCap";

describe("Outlier guardrail", () => {
  function check(ratio: number): PriceCheck {
    return { lineNo: 1, vendorId: "v1", price: 100 * ratio, peerMedian: 100, ratio };
  }

  it("flags a price at 3.5x the peer median", async () => {
    const result = await outlierGuardrail.check({
      stage: "normalize",
      metadata: { outlierChecks: [check(3.5)] },
    });
    expect(result.kind).toBe("flag");
  });

  it("flags a price at 1/4x the peer median", async () => {
    const result = await outlierGuardrail.check({
      stage: "normalize",
      metadata: { outlierChecks: [check(0.25)] },
    });
    expect(result.kind).toBe("flag");
  });

  it("passes a price within normal band (0.8x-1.5x)", async () => {
    const result = await outlierGuardrail.check({
      stage: "normalize",
      metadata: { outlierChecks: [check(1.2)] },
    });
    expect(result.kind).toBe("pass");
  });

  it("passes when no outlier checks are provided at all", async () => {
    const result = await outlierGuardrail.check({ stage: "normalize", metadata: {} });
    expect(result.kind).toBe("pass");
  });

  it("reports every flagged line in details.flagged", async () => {
    const result = await outlierGuardrail.check({
      stage: "normalize",
      metadata: { outlierChecks: [check(1.0), check(4.0), check(0.2)] },
    });
    expect(result.kind).toBe("flag");
    expect((result.details?.flagged as PriceCheck[]).length).toBe(2);
  });
});

describe("Cost cap guardrail", () => {
  // costCap.ts tracks spend in a module-level Map keyed by eventId — use a
  // fresh, unique eventId per test so tests don't leak state into each other.
  let eventId: string;
  beforeEach(() => {
    eventId = `test-event-${Math.random().toString(36).slice(2)}`;
  });

  it("starts at zero spend for a new event", () => {
    expect(getEventSpend(eventId)).toBe(0);
  });

  it("recordTokenSpend accumulates across multiple calls", () => {
    recordTokenSpend(eventId, 1000, 500, "llama-3.3-70b-versatile");
    recordTokenSpend(eventId, 1000, 500, "llama-3.3-70b-versatile");
    expect(getEventSpend(eventId)).toBeGreaterThan(0);
    const afterTwo = getEventSpend(eventId);
    recordTokenSpend(eventId, 1000, 500, "llama-3.3-70b-versatile");
    expect(getEventSpend(eventId)).toBeGreaterThan(afterTwo);
  });

  it("passes when spend is well under the cap", async () => {
    recordTokenSpend(eventId, 100, 50, "llama-3.1-8b-instant");
    const result = await costCapGuardrail.check({ stage: "extract", eventId });
    expect(result.kind).toBe("pass");
  });

  it("blocks once spend reaches the configured cap", async () => {
    const cap = parseFloat(process.env.COST_CAP_PER_EVENT_USD ?? "5");
    // A huge token count on the most expensive model tier guarantees crossing the cap.
    recordTokenSpend(eventId, cap * 10_000_000, 0, "llama-3.3-70b-versatile");
    const result = await costCapGuardrail.check({ stage: "extract", eventId });
    expect(result.kind).toBe("block");
  });

  it("spend is isolated per event — event A's spend doesn't affect event B", () => {
    const eventA = `${eventId}-a`;
    const eventB = `${eventId}-b`;
    recordTokenSpend(eventA, 1_000_000, 500_000, "llama-3.3-70b-versatile");
    expect(getEventSpend(eventB)).toBe(0);
    expect(getEventSpend(eventA)).toBeGreaterThan(0);
  });

  it("passes when eventId is absent (nothing to check)", async () => {
    const result = await costCapGuardrail.check({ stage: "extract" });
    expect(result.kind).toBe("pass");
  });
});
