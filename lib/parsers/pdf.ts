import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import Anthropic from "@anthropic-ai/sdk";

const PARSER_VERSION = "pdf-v1";
const MODEL = process.env.MODEL_SMART ?? "claude-sonnet-4-6";

export const pdfParser: Parser = {
  id: "pdf",
  supportedMimeTypes: ["application/pdf"],

  canHandle(ctx: ParserContext): boolean {
    return ctx.mimeType === "application/pdf" || ctx.filename.endsWith(".pdf");
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode
    if (content.startsWith("{")) {
      return parseFixture(ctx, JSON.parse(content));
    }

    // Real PDF: try text layer first via pdf-parse
    try {
      // Dynamic import to avoid issues in edge runtimes
      const pdfParse = (await import("pdf-parse")).default;
      const data = await pdfParse(ctx.content as Buffer);
      if (data.text.trim().length > 100) {
        return extractFromText(ctx, data.text, data.numpages);
      }
    } catch {
      // Fall through to vision
    }

    // Fall back to Claude vision
    return extractViaVision(ctx);
  },
};

async function extractFromText(ctx: ParserContext, text: string, pages: number): Promise<ExtractedQuote> {
  const client = new Anthropic();

  const prompt = `You are extracting a vendor price quote from PDF text. The PDF has ${pages} pages.

Return a JSON object matching this exact schema (all string/number values):
{
  "currency": "INR",
  "incoterm": "EXW" | "FOB" | "CIF" | "DAP" | "DDP" | null,
  "validity_days": number | null,
  "lead_time_days": number | null,
  "vendor_stated_total": number | null,
  "lines": [
    {
      "description": string,
      "unit_price": number | null,
      "uom": string,
      "currency": string,
      "state": "QUOTED" | "NOT_QUOTED" | "NO_BID" | "ILLEGIBLE",
      "page": number,
      "snippet": string  // verbatim source text for this line
    }
  ],
  "discounts": [
    {
      "type": "PERCENTAGE" | "FIXED",
      "value": number,
      "scope": "basket" | "line_range",
      "scope_detail": string,  // e.g. "Lines 1-10"
      "page": number,
      "snippet": string
    }
  ],
  "charges": [
    {
      "type": "FREIGHT" | "TOOLING" | "OTHER",
      "value": number,
      "snippet": string
    }
  ]
}

CRITICAL:
- Include ALL lines, even those marked N/A or not quoted
- State is NO_BID if vendor explicitly says they won't quote it
- State is NOT_QUOTED if line simply absent
- State is ILLEGIBLE if present but value unreadable
- Capture footnotes as discounts with their page and exact text
- Never invent numbers — use null if uncertain
- snippet must be verbatim from the PDF (up to 200 chars)

PDF TEXT:
${text.slice(0, 12000)}`;

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{ role: "user", content: prompt }],
  });

  const raw = JSON.parse(extractJsonBlock(resp.content[0].type === "text" ? resp.content[0].text : "{}"));
  return buildExtractedQuote(ctx, raw, PARSER_VERSION);
}

async function extractViaVision(ctx: ParserContext): Promise<ExtractedQuote> {
  const client = new Anthropic();
  const base64 = (ctx.content as Buffer).toString("base64");

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: "application/pdf", data: base64 },
        },
        {
          type: "text",
          text: `Extract the vendor price quote from this PDF. Return JSON with the same schema as described for PDF text extraction. If any region is illegible, set state to ILLEGIBLE and set unit_price to null — do not guess.`,
        },
      ],
    }],
  });

  const raw = JSON.parse(extractJsonBlock(resp.content[0].type === "text" ? resp.content[0].text : "{}"));
  return buildExtractedQuote(ctx, raw, PARSER_VERSION + "-vision");
}

// Parse our JSON fixture format
function parseFixture(ctx: ParserContext, fixture: Record<string, unknown>): ExtractedQuote {
  if (fixture.type !== "PDF_FIXTURE") throw new Error("Not a PDF fixture");

  const textRows = fixture.textContent as Array<Record<string, unknown>>;
  const footnotes = fixture.footnotes as Array<{ page: number; text: string; bbox: Record<string, number> }>;
  const notQuotedLines = new Set<number>((fixture.notQuoted as number[]) ?? []);

  // Build set of quoted line numbers
  const quotedLineNos = new Set(textRows.map(r => Number(r["Line No"])));

  const lines: ExtractedQuoteLine[] = [];

  // Add quoted lines
  for (const row of textRows) {
    const lineNo = Number(row["Line No"]);
    const desc = String(row["Description"] ?? "");
    const priceRaw = row["Unit Price (INR)"];
    const uom = String(row["UoM"] ?? "");
    const page = Number(row["page"] ?? 1);
    const price = typeof priceRaw === "number" ? priceRaw : parseLocaleNumber(String(priceRaw)).value;
    const snippet = `Line ${lineNo}: ${desc} @ ${priceRaw}`;

    lines.push({
      rawDescription: { value: desc, confidence: 0.95, provenance: { artifactId: ctx.artifactId, page, snippet: desc } },
      rawUnitPrice: { value: price, confidence: 0.92, provenance: { artifactId: ctx.artifactId, page, snippet } },
      rawUom: { value: uom, confidence: 0.93, provenance: { artifactId: ctx.artifactId, page, snippet: uom } },
      rawCurrency: { value: "INR", confidence: 0.88, provenance: { artifactId: ctx.artifactId, page, snippet: "column header" } },
      state: "QUOTED",
      vendorLineRef: String(lineNo),
    });
  }

  // Add not-quoted lines
  for (const lineNo of notQuotedLines) {
    lines.push({
      rawDescription: { value: `Line ${lineNo} (not quoted)`, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      rawUnitPrice: { value: null, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      rawUom: { value: "", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      rawCurrency: { value: "INR", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      state: "NOT_QUOTED",
      vendorLineRef: String(lineNo),
    });
  }

  // Build discounts from footnotes
  const discounts = footnotes.map(fn => ({
    type: "PERCENTAGE" as const,
    value: {
      value: extractPercentage(fn.text) ?? 0,
      confidence: 0.88,
      provenance: { artifactId: ctx.artifactId, page: fn.page, bbox: fn.bbox as { x: number; y: number; w: number; h: number }, snippet: fn.text },
    },
    scope: JSON.stringify({ lineRange: extractLineRange(fn.text) }),
    note: {
      value: fn.text,
      confidence: 0.9,
      provenance: { artifactId: ctx.artifactId, page: fn.page, bbox: fn.bbox as { x: number; y: number; w: number; h: number }, snippet: fn.text },
    },
  }));

  const freightRaw = fixture.freight as { value: number; currency: string } | undefined;

  return {
    artifactId: ctx.artifactId,
    currency: { value: "INR", confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "column header" } },
    incoterm: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: Number(fixture.validity_days ?? 30), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "footer" } },
    leadTimeDays: { value: Number(fixture.lead_time_days ?? 10), confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "footer" } },
    vendorStatedTotal: { value: fixture.vendor_stated_total as number ?? null, confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "total" } },
    lines,
    discounts,
    charges: freightRaw ? [{
      type: "FREIGHT" as const,
      value: { value: freightRaw.value, confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "freight" } },
      scope: undefined,
    }] : [],
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

// Build a full ExtractedQuote from raw LLM JSON output
function buildExtractedQuote(ctx: ParserContext, raw: Record<string, unknown>, parserVer: string): ExtractedQuote {
  const lines = (raw.lines as Array<Record<string, unknown>> ?? []).map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    const page = Number(r.page ?? 1);
    const snippet = String(r.snippet ?? "");

    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.9, provenance: { artifactId: ctx.artifactId, page, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: price,
        confidence: numericConfidence({ rawValue: priceRaw, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: false, hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, page, snippet },
      },
      rawUom: { value: String(r.uom ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, page, snippet: String(r.uom ?? "") } },
      rawCurrency: { value: String(r.currency ?? raw.currency ?? "INR"), confidence: 0.8, provenance: { artifactId: ctx.artifactId, page, snippet } },
      state: (r.state as "QUOTED" | "NOT_QUOTED" | "NO_BID" | "ILLEGIBLE" | "CONFLICTED" | "UNRESOLVABLE") ?? "UNRESOLVABLE",
      vendorLineRef: String(r.line_no ?? ""),
    };
  });

  return {
    artifactId: ctx.artifactId,
    currency: {
      value: String(raw.currency ?? "INR"),
      confidence: 0.85,
      provenance: { artifactId: ctx.artifactId, snippet: "header" },
    },
    incoterm: {
      value: raw.incoterm as string | null ?? null,
      confidence: raw.incoterm ? 0.8 : 0,
      provenance: { artifactId: ctx.artifactId, snippet: "" },
    },
    validityDays: {
      value: raw.validity_days as number | null ?? null,
      confidence: raw.validity_days ? 0.85 : 0,
      provenance: { artifactId: ctx.artifactId, snippet: "" },
    },
    leadTimeDays: {
      value: raw.lead_time_days as number | null ?? null,
      confidence: raw.lead_time_days ? 0.85 : 0,
      provenance: { artifactId: ctx.artifactId, snippet: "" },
    },
    vendorStatedTotal: {
      value: raw.vendor_stated_total as number | null ?? null,
      confidence: raw.vendor_stated_total ? 0.85 : 0,
      provenance: { artifactId: ctx.artifactId, snippet: "" },
    },
    lines,
    parserVersion: parserVer,
    extractedAt: new Date().toISOString(),
  };
}

function extractJsonBlock(text: string): string {
  const m = text.match(/```json\n?([\s\S]*?)\n?```/) ?? text.match(/(\{[\s\S]*\})/);
  return m ? m[1] : "{}";
}

function extractPercentage(text: string): number | null {
  const m = text.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? parseFloat(m[1]) : null;
}

function extractLineRange(text: string): string {
  const m = text.match(/[Ll]ines?\s+(\d+)\s+(?:through|to|-)\s+(\d+)/);
  if (m) return `${m[1]}-${m[2]}`;
  const single = text.match(/[Ll]ines?\s+(\d+)/);
  return single ? single[1] : "all";
}
