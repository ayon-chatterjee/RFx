import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import Anthropic from "@anthropic-ai/sdk";

const PARSER_VERSION = "docx-v1";
const MODEL = process.env.MODEL_SMART ?? "claude-sonnet-4-6";

export const docxParser: Parser = {
  id: "docx",
  supportedMimeTypes: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
  ],

  canHandle(ctx: ParserContext): boolean {
    return (
      this.supportedMimeTypes.includes(ctx.mimeType) ||
      ctx.filename.endsWith(".docx") ||
      ctx.filename.endsWith(".doc")
    );
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode
    if (content.startsWith("{")) {
      return parseFixture(ctx, JSON.parse(content));
    }

    // Real DOCX: extract with mammoth then parse with LLM
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer: ctx.content as Buffer });
    return extractFromText(ctx, result.value);
  },
};

async function extractFromText(ctx: ParserContext, text: string): Promise<ExtractedQuote> {
  const client = new Anthropic();

  const prompt = `You are extracting a vendor price quote from a Word document.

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
      "line_no": string,
      "description": string,
      "unit_price": number | null,
      "uom": string,
      "currency": string,
      "state": "QUOTED" | "NOT_QUOTED" | "NO_BID" | "ILLEGIBLE",
      "snippet": string
    }
  ],
  "charges": [
    { "type": "FREIGHT" | "OTHER", "value": number, "snippet": string }
  ]
}

Rules:
- Extract from BOTH tables AND prose paragraphs
- If a price appears in prose text ("Line 5 is ₹42 per sheet"), extract it
- Mark NO_BID if vendor explicitly declines that item
- snippet = verbatim source text (max 150 chars)
- Never invent numbers

DOCUMENT TEXT:
${text.slice(0, 10000)}`;

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{ role: "user", content: prompt }],
  });

  const raw = JSON.parse(extractJsonBlock(resp.content[0].type === "text" ? resp.content[0].text : "{}"));
  return buildFromRaw(ctx, raw, PARSER_VERSION);
}

function parseFixture(ctx: ParserContext, fixture: Record<string, unknown>): ExtractedQuote {
  if (fixture.type !== "DOCX_FIXTURE") throw new Error("Not a DOCX fixture");

  const tableRows = fixture.tableRows as Array<Record<string, unknown>>;
  const noQuoteLines = new Set<number>((fixture.noQuote as number[]) ?? []);
  const proseOverrides = fixture.proseOverrides as Array<{ lineNo: number; text: string }> ?? [];
  const preamble = String(fixture.preamble ?? "");

  const lines: ExtractedQuoteLine[] = [];

  for (const row of tableRows) {
    const lineNo = Number(row["Line"] ?? row["Line No"] ?? 0);
    const desc = String(row["Item"] ?? row["Description"] ?? "");
    const priceRaw = row["Rate (₹)"] ?? row["Price"];
    const uom = String(row["Unit"] ?? row["UoM"] ?? "");
    const price = typeof priceRaw === "number" ? priceRaw : parseLocaleNumber(String(priceRaw)).value;
    const snippet = `Row ${lineNo}: ${desc} ${priceRaw}`;

    lines.push({
      rawDescription: { value: desc, confidence: 0.93, provenance: { artifactId: ctx.artifactId, snippet: desc } },
      rawUnitPrice: { value: price, confidence: 0.91, provenance: { artifactId: ctx.artifactId, snippet } },
      rawUom: { value: uom, confidence: 0.92, provenance: { artifactId: ctx.artifactId, snippet: uom } },
      rawCurrency: { value: "INR", confidence: 0.87, provenance: { artifactId: ctx.artifactId, snippet: "table header" } },
      state: "QUOTED",
      vendorLineRef: String(lineNo),
    });
  }

  // Prose overrides: parse prices from body text
  for (const po of proseOverrides) {
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(extractPriceFromProse(po.text));
    const existingIdx = lines.findIndex(l => l.vendorLineRef === String(po.lineNo));
    const entry: ExtractedQuoteLine = {
      rawDescription: { value: `Line ${po.lineNo} (from prose)`, confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: po.text } },
      rawUnitPrice: {
        value: price,
        confidence: numericConfidence({ rawValue: po.text, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: po.text.includes("₹"), hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, snippet: po.text.slice(0, 150) },
      },
      rawUom: { value: extractUomFromProse(po.text), confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet: po.text } },
      rawCurrency: { value: "INR", confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: po.text } },
      state: "QUOTED",
      vendorLineRef: String(po.lineNo),
      assumptions: { source: "prose_override" },
    };
    if (existingIdx >= 0) lines[existingIdx] = entry;
    else lines.push(entry);
  }

  // Add no-quote lines
  for (const lineNo of noQuoteLines) {
    if (!lines.find(l => l.vendorLineRef === String(lineNo))) {
      lines.push({
        rawDescription: { value: `Line ${lineNo}`, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawUnitPrice: { value: null, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawUom: { value: "", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        rawCurrency: { value: "INR", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
        state: "NO_BID",
        vendorLineRef: String(lineNo),
      });
    }
  }

  const freightRaw = fixture.freight as { value: number; note: string } | undefined;

  // Extract lead time from preamble
  const leadTimeMatch = preamble.match(/(\d+)\s+(?:working\s+)?days?/i);
  const leadTimeDays = leadTimeMatch ? parseInt(leadTimeMatch[1]) : null;

  return {
    artifactId: ctx.artifactId,
    currency: { value: "INR", confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "table header" } },
    incoterm: {
      value: preamble.toLowerCase().includes("ex-works") ? "EXW" : null,
      confidence: preamble.toLowerCase().includes("ex-works") ? 0.9 : 0,
      provenance: { artifactId: ctx.artifactId, snippet: preamble.slice(0, 100) },
    },
    validityDays: { value: Number(fixture.validity_days ?? 45), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "footer" } },
    leadTimeDays: { value: leadTimeDays, confidence: leadTimeDays ? 0.85 : 0, provenance: { artifactId: ctx.artifactId, snippet: preamble } },
    vendorStatedTotal: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    charges: freightRaw && freightRaw.value > 0 ? [{
      type: "FREIGHT" as const,
      value: { value: freightRaw.value, confidence: 0.88, provenance: { artifactId: ctx.artifactId, snippet: freightRaw.note ?? "" } },
      scope: undefined,
    }] : [],
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

function buildFromRaw(ctx: ParserContext, raw: Record<string, unknown>, parserVer: string): ExtractedQuote {
  const lines = (raw.lines as Array<Record<string, unknown>> ?? []).map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    const snippet = String(r.snippet ?? "");
    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.88, provenance: { artifactId: ctx.artifactId, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: price,
        confidence: numericConfidence({ rawValue: priceRaw, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: false, hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, snippet },
      },
      rawUom: { value: String(r.uom ?? ""), confidence: 0.82, provenance: { artifactId: ctx.artifactId, snippet: String(r.uom ?? "") } },
      rawCurrency: { value: String(r.currency ?? raw.currency ?? "INR"), confidence: 0.78, provenance: { artifactId: ctx.artifactId, snippet } },
      state: (r.state as "QUOTED" | "NOT_QUOTED" | "NO_BID" | "ILLEGIBLE" | "CONFLICTED" | "UNRESOLVABLE") ?? "UNRESOLVABLE",
      vendorLineRef: String(r.line_no ?? ""),
    };
  });

  return {
    artifactId: ctx.artifactId,
    currency: { value: String(raw.currency ?? "INR"), confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    incoterm: { value: raw.incoterm as string | null ?? null, confidence: raw.incoterm ? 0.8 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: raw.validity_days as number | null ?? null, confidence: raw.validity_days ? 0.82 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    leadTimeDays: { value: raw.lead_time_days as number | null ?? null, confidence: raw.lead_time_days ? 0.82 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    vendorStatedTotal: { value: raw.vendor_stated_total as number | null ?? null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    parserVersion: parserVer,
    extractedAt: new Date().toISOString(),
  };
}

function extractJsonBlock(text: string): string {
  const m = text.match(/```json\n?([\s\S]*?)\n?```/) ?? text.match(/(\{[\s\S]*\})/);
  return m ? m[1] : "{}";
}

function extractPriceFromProse(text: string): string {
  const m = text.match(/[₹$€]\s*([\d,]+(?:\.\d+)?)/);
  return m ? m[1] : "";
}

function extractUomFromProse(text: string): string {
  const m = text.match(/per\s+([a-z]+)/i);
  return m ? m[1] : "";
}
