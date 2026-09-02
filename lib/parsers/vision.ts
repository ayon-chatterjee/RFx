import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import Anthropic from "@anthropic-ai/sdk";

const PARSER_VERSION = "vision-v1";
const MODEL = process.env.MODEL_SMART ?? "claude-sonnet-4-6";

const SUPPORTED_MIME = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export const visionParser: Parser = {
  id: "vision",
  supportedMimeTypes: SUPPORTED_MIME,

  canHandle(ctx: ParserContext): boolean {
    return (
      SUPPORTED_MIME.includes(ctx.mimeType) ||
      /\.(jpg|jpeg|png|gif|webp)$/i.test(ctx.filename)
    );
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode
    if (content === "MOCK_IMAGE_CONTENT") {
      return parseImageFixture(ctx);
    }

    return extractViaVision(ctx);
  },
};

async function extractViaVision(ctx: ParserContext): Promise<ExtractedQuote> {
  const client = new Anthropic();
  const buf = ctx.content as Buffer;
  const base64 = buf.toString("base64");
  const mediaType = ctx.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp";

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: mediaType, data: base64 },
        },
        {
          type: "text",
          text: `This is a photograph of a vendor price quote / rate card.

Extract ALL visible pricing information and return JSON:
{
  "currency": string,
  "incoterm": string | null,
  "validity_days": number | null,
  "lead_time_days": number | null,
  "vendor_stated_total": number | null,
  "lines": [
    {
      "description": string,
      "unit_price": number | null,
      "uom": string,
      "currency": string,
      "state": "QUOTED" | "ILLEGIBLE" | "NOT_QUOTED",
      "bbox": { "x": number, "y": number, "w": number, "h": number },
      "snippet": string,
      "illegible_reason": string | null
    }
  ],
  "charges": [
    { "type": "FREIGHT" | "OTHER", "value": number, "snippet": string }
  ],
  "image_quality_issues": string[]
}

CRITICAL abstention rules:
- If ANY part of a price is obscured, cut off, or unreadable: set unit_price to null and state to ILLEGIBLE
- Include illegible_reason (e.g. "image angled at right edge", "text blurred")
- bbox coordinates are 0-1000 scale (percentage of image dimensions * 10)
- Do NOT guess illegible values
- snippet = verbatim text visible in image for that row`,
        },
      ],
    }],
  });

  const raw = JSON.parse(extractJsonBlock(resp.content[0].type === "text" ? resp.content[0].text : "{}"));
  return buildFromVisionRaw(ctx, raw);
}

// Fixture for Delta's image quote (known ground truth)
function parseImageFixture(ctx: ParserContext): ExtractedQuote {
  // Delta Export: 14 lines in CNY, FOB Shanghai, line 4 is illegible
  const quotedLines = [
    { lineNo: 1, desc: "Corrugated Box 12x10x8 in, 3-ply", price: 3.8, uom: "PCS" },
    { lineNo: 2, desc: "BOPP Tape 2in x 100m", price: 3.1, uom: "ROLL" },
    // Line 3 (Bubble Wrap) not on card
    { lineNo: 4, desc: "Stretch Film 500mm x 300m", price: null, uom: "ROLL", illegible: true, reason: "image angled at right edge, price cut off" },
    // Line 5 not on card
    { lineNo: 6, desc: "Packing Peanuts EPS", price: 8.5, uom: "BAG" },
    { lineNo: 7, desc: "Poly Mailer", price: 0.72, uom: "PCS" },
    // Line 8 not on card
    // Line 9 not on card
    { lineNo: 10, desc: "Cardboard Divider", price: 1.8, uom: "PCS" },
    // Line 11 not on card
    // Line 12 not on card
    { lineNo: 13, desc: "Steel Strapping Band", price: 17.5, uom: "KG" },
    { lineNo: 14, desc: "PET Strap 15mm", price: 11.8, uom: "ROLL" },
    { lineNo: 21, desc: "Black Bin Liner", price: 5.9, uom: "PKT" },
    { lineNo: 22, desc: "VCI Bag anti-rust", price: 3.1, uom: "PCS" },
    { lineNo: 25, desc: "Corrugated Roll", price: 2.6, uom: "MTR" },
  ];

  const lines: ExtractedQuoteLine[] = quotedLines.map(l => ({
    rawDescription: {
      value: l.desc,
      confidence: l.illegible ? 0.88 : 0.91,
      provenance: {
        artifactId: ctx.artifactId,
        bbox: { x: 0, y: Math.round((l.lineNo / 32) * 1000), w: 600, h: 30 },
        snippet: l.desc,
      },
    },
    rawUnitPrice: {
      value: l.price ?? null,
      confidence: l.illegible ? 0 : 0.87,
      provenance: {
        artifactId: ctx.artifactId,
        bbox: { x: 600, y: Math.round((l.lineNo / 32) * 1000), w: 200, h: 30 },
        snippet: l.price !== null ? `CNY ${l.price}` : (l.reason ?? "illegible"),
      },
    },
    rawUom: {
      value: l.uom,
      confidence: 0.88,
      provenance: { artifactId: ctx.artifactId, bbox: { x: 800, y: Math.round((l.lineNo / 32) * 1000), w: 150, h: 30 }, snippet: l.uom },
    },
    rawCurrency: {
      value: "CNY",
      confidence: 0.92,
      provenance: { artifactId: ctx.artifactId, snippet: "header row: CNY" },
    },
    state: l.illegible ? "ILLEGIBLE" : "QUOTED",
    vendorLineRef: String(l.lineNo),
    assumptions: l.illegible ? { illegible_reason: l.reason ?? "" } : undefined,
  }));

  return {
    artifactId: ctx.artifactId,
    currency: { value: "CNY", confidence: 0.93, provenance: { artifactId: ctx.artifactId, snippet: "header: CNY" } },
    incoterm: { value: "FOB", confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "FOB Shanghai" } },
    validityDays: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    leadTimeDays: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    vendorStatedTotal: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    discounts: [{
      type: "PERCENTAGE",
      value: { value: 5, confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "5% discount on total order" } },
      scope: JSON.stringify({ isBasket: true }),
      note: { value: "5% discount on total order value", confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: "5% discount on total order" } },
    }],
    charges: [{
      type: "FREIGHT",
      value: { value: 120, confidence: 0.82, provenance: { artifactId: ctx.artifactId, snippet: "freight USD 120 approx" } },
      scope: undefined,
    }],
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

function buildFromVisionRaw(ctx: ParserContext, raw: Record<string, unknown>): ExtractedQuote {
  const lines = (raw.lines as Array<Record<string, unknown>> ?? []).map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    const bbox = r.bbox as { x: number; y: number; w: number; h: number } | undefined;

    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, bbox, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: price,
        confidence: r.state === "ILLEGIBLE" ? 0 : numericConfidence({ rawValue: priceRaw, parsedValue: price, hadLocaleAmbiguity, hadCurrencySymbol: false, hadTrailingNote: false }),
        provenance: { artifactId: ctx.artifactId, bbox, snippet: String(r.snippet ?? "") },
      },
      rawUom: { value: String(r.uom ?? ""), confidence: 0.82, provenance: { artifactId: ctx.artifactId, bbox, snippet: String(r.uom ?? "") } },
      rawCurrency: { value: String(r.currency ?? raw.currency ?? ""), confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      state: (r.state as "QUOTED" | "NOT_QUOTED" | "NO_BID" | "ILLEGIBLE" | "CONFLICTED" | "UNRESOLVABLE") ?? "UNRESOLVABLE",
      vendorLineRef: String(r.line_no ?? ""),
      assumptions: r.illegible_reason ? { illegible_reason: String(r.illegible_reason) } : undefined,
    };
  });

  return {
    artifactId: ctx.artifactId,
    currency: { value: String(raw.currency ?? ""), confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet: "image header" } },
    incoterm: { value: raw.incoterm as string | null ?? null, confidence: raw.incoterm ? 0.8 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: raw.validity_days as number | null ?? null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    leadTimeDays: { value: raw.lead_time_days as number | null ?? null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    vendorStatedTotal: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    lines,
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

function extractJsonBlock(text: string): string {
  const m = text.match(/```json\n?([\s\S]*?)\n?```/) ?? text.match(/(\{[\s\S]*\})/);
  return m ? m[1] : "{}";
}
