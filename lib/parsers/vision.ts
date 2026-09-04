import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import { llmJsonWithFallback, imageContentPart } from "@/lib/llm/parseJson";
import { ExtractorError } from "@/lib/errors";

const PARSER_VERSION = "vision-v1";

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

  // No hardcoded fixture path. Every image — including the demo's angled rate-card
  // photo — goes through the real vision model. A weaker model may score lower on
  // accuracy, but it never returns a canned answer.
  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    if (!Buffer.isBuffer(ctx.content)) {
      throw new ExtractorError("Image content must be a Buffer for real parsing");
    }
    if (ctx.content.length === 0) {
      throw new ExtractorError("Empty image file (0 bytes)");
    }
    return extractViaVision(ctx);
  },
};

async function extractViaVision(ctx: ParserContext): Promise<ExtractedQuote> {
  const buf = ctx.content as Buffer;
  const base64 = buf.toString("base64");

  const systemPrompt = `You are extracting a vendor price quote from a photograph of a printed rate card. Always respond with a single JSON object and nothing else.`;

  const { data: raw } = await llmJsonWithFallback<Record<string, unknown>>({
    useVisionModel: true,
    systemPrompt,
    userContent: [
      imageContentPart(base64, ctx.mimeType),
      {
        type: "text",
        text: `This is a photograph of a vendor price quote / rate card, possibly taken at an angle.

Extract ALL visible pricing information and return JSON:
{
  "currency": string,
  "incoterm": string | null,
  "validity_days": number | null,
  "lead_time_days": number | null,
  "vendor_stated_total": number | null,
  "lines": [
    {
      "line_no": string,  // the RFx line number this entry corresponds to, e.g. "1", "12" — look for "Line N" style labels in the image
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
- Do NOT guess illegible values — a fabricated price is far worse than no price
- snippet = verbatim text visible in image for that row`,
      },
    ],
    eventId: ctx.eventId,
  });

  return buildFromVisionRaw(ctx, raw);
}

function buildFromVisionRaw(ctx: ParserContext, raw: Record<string, unknown>): ExtractedQuote {
  const lines = (raw.lines as Array<Record<string, unknown>> ?? []).map(r => {
    const priceRaw = String(r.unit_price ?? "");
    const { value: price, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);
    const bbox = r.bbox as { x: number; y: number; w: number; h: number } | undefined;

    return {
      rawDescription: { value: String(r.description ?? ""), confidence: 0.85, provenance: { artifactId: ctx.artifactId, bbox, snippet: String(r.description ?? "") } },
      rawUnitPrice: {
        value: r.state === "ILLEGIBLE" ? null : price,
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
