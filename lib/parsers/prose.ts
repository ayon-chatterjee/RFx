import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import { llmJsonWithFallback } from "@/lib/llm/parseJson";

const PARSER_VERSION = "prose-v1";

export const proseParser: Parser = {
  id: "prose",
  supportedMimeTypes: ["text/plain", "text/html", "message/rfc822"],

  canHandle(ctx: ParserContext): boolean {
    // Prose parser is the fallback — handles any text content
    return (
      this.supportedMimeTypes.includes(ctx.mimeType) ||
      ctx.filename.endsWith(".txt") ||
      ctx.filename.endsWith(".eml") ||
      ctx.mimeType.startsWith("text/")
    );
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    const text = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Check for fixture format
    if (text.startsWith("{")) {
      try {
        const fixture = JSON.parse(text);
        if (fixture.type === "PROSE_FIXTURE") {
          return parseFixture(ctx, fixture);
        }
      } catch {
        // Not JSON, fall through to LLM
      }
    }

    return extractFromText(ctx, text);
  },
};

async function extractFromText(ctx: ParserContext, text: string): Promise<ExtractedQuote> {
  // Build context about what we're looking for
  const rfxContext = ctx.rfxLines
    ? `The RFx covers these lines:\n${ctx.rfxLines.map(l => `  Line ${l.lineNo}: ${l.description} (${l.uom})`).join("\n")}`
    : "";

  const systemPrompt = `You are extracting a vendor price quote from a plain-text email or prose document. Always respond with a single JSON object and nothing else — no prose, no markdown fences.`;

  const prompt = `${rfxContext}

Return JSON:
{
  "currency": string,
  "incoterm": string | null,
  "validity_days": number | null,
  "lead_time_days": number | null,
  "vendor_stated_total": number | null,
  "payment_terms": string | null,
  "lines": [
    {
      "line_no": string,       // match to RFx line numbers above where possible
      "description": string,
      "unit_price": number | null,
      "uom": string,           // the unit the vendor actually quoted in (e.g. "100 pieces", "box of 50", "carton") — do NOT silently normalise to the RFx unit
      "currency": string,
      "state": "QUOTED" | "NOT_QUOTED" | "NO_BID",
      "snippet": string        // verbatim source text (max 200 chars)
    }
  ],
  "charges": [
    { "type": "FREIGHT" | "OTHER", "value": number, "currency": string, "snippet": string }
  ],
  "not_quoted_lines": [string],  // line nos/descriptions explicitly not quoted
  "min_order": string | null
}

Rules:
- Match every price mention to an RFx line if possible
- If vendor says "items X, Y, Z are outside our range", mark those as NO_BID
- Parse "EUR 5.80 per roll" into { unit_price: 5.80, currency: "EUR", uom: "roll" }
- Parse "EUR 0.52 per 100 pieces" into { unit_price: 0.52, currency: "EUR", uom: "100 pieces" } — report the vendor's actual unit verbatim, never convert or assume a pack size yourself
- Parse "Lead time: 18 working days" into lead_time_days: 18
- snippet must be verbatim from the email (not paraphrased)

EMAIL TEXT:
${text.slice(0, 8000)}`;

  const { data: raw } = await llmJsonWithFallback<Record<string, unknown>>({
    systemPrompt,
    userContent: prompt,
    eventId: ctx.eventId,
  });

  return buildFromRaw(ctx, raw);
}

function parseFixture(ctx: ParserContext, fixture: Record<string, unknown>): ExtractedQuote {
  const lines = (fixture.lines as Array<Record<string, unknown>> ?? []).map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.88, provenance: { artifactId: ctx.artifactId, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: price,
        confidence: numericConfidence({ rawValue: priceRaw, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: priceRaw.includes("EUR") || priceRaw.includes("€"), hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, snippet: String(r.snippet ?? priceRaw) },
      },
      rawUom: { value: String(r.uom ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: String(r.uom ?? "") } },
      rawCurrency: { value: String(r.currency ?? fixture.currency ?? "INR"), confidence: 0.82, provenance: { artifactId: ctx.artifactId, snippet: String(r.snippet ?? "") } },
      state: (r.state as "QUOTED" | "NOT_QUOTED" | "NO_BID") ?? "QUOTED",
      vendorLineRef: String(r.line_no ?? ""),
    };
  });

  return {
    artifactId: ctx.artifactId,
    currency: { value: String(fixture.currency ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    incoterm: { value: fixture.incoterm as string | null ?? null, confidence: fixture.incoterm ? 0.88 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: fixture.validity_days as number | null ?? null, confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    leadTimeDays: { value: fixture.lead_time_days as number | null ?? null, confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    vendorStatedTotal: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

function buildFromRaw(ctx: ParserContext, raw: Record<string, unknown>): ExtractedQuote {
  const rawLines = raw.lines as Array<Record<string, unknown>> ?? [];

  const lines: ExtractedQuoteLine[] = rawLines.map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    const snippet = String(r.snippet ?? "");

    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: price,
        confidence: numericConfidence({ rawValue: priceRaw, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: /[€$£₹]/.test(priceRaw), hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, snippet },
      },
      rawUom: { value: String(r.uom ?? ""), confidence: 0.82, provenance: { artifactId: ctx.artifactId, snippet: String(r.uom ?? "") } },
      rawCurrency: { value: String(r.currency ?? raw.currency ?? ""), confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet } },
      state: (r.state as "QUOTED" | "NOT_QUOTED" | "NO_BID") ?? "QUOTED",
      vendorLineRef: String(r.line_no ?? ""),
    };
  });

  // Explicitly not-quoted lines
  for (const lineRef of (raw.not_quoted_lines as string[] ?? [])) {
    if (!lines.find(l => l.vendorLineRef === lineRef)) {
      lines.push({
        rawDescription: { value: `Line ${lineRef}`, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawUnitPrice: { value: null, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawUom: { value: "", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawCurrency: { value: String(raw.currency ?? ""), confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        state: "NOT_QUOTED",
        vendorLineRef: lineRef,
      });
    }
  }

  return {
    artifactId: ctx.artifactId,
    currency: { value: String(raw.currency ?? ""), confidence: 0.82, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    incoterm: { value: raw.incoterm as string | null ?? null, confidence: raw.incoterm ? 0.82 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: raw.validity_days as number | null ?? null, confidence: raw.validity_days ? 0.80 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    leadTimeDays: { value: raw.lead_time_days as number | null ?? null, confidence: raw.lead_time_days ? 0.82 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    vendorStatedTotal: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}
