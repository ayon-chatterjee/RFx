import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import { llmJsonWithFallback, imageContentPart } from "@/lib/llm/parseJson";
import { ExtractorError } from "@/lib/errors";

const PARSER_VERSION = "pdf-v1";
const execFileAsync = promisify(execFile);
const MAX_VISION_PAGES = 4;

export const pdfParser: Parser = {
  id: "pdf",
  supportedMimeTypes: ["application/pdf"],

  canHandle(ctx: ParserContext): boolean {
    return ctx.mimeType === "application/pdf" || ctx.filename.endsWith(".pdf");
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode — isolated parser unit tests only, never used by the demo/ingestion path.
    if (content.startsWith("{")) {
      return parseFixture(ctx, JSON.parse(content));
    }

    if (!Buffer.isBuffer(ctx.content)) {
      throw new ExtractorError("PDF content must be a Buffer for real parsing");
    }
    if (ctx.content.length === 0) {
      throw new ExtractorError("Empty PDF file (0 bytes)");
    }

    // Real PDF: try text layer first via pdf-parse (v2 API — class-based, not a default function).
    // This try/catch covers ONLY text-layer detection — an LLM failure inside
    // extractFromText() must propagate directly, not be silently reinterpreted
    // as "no text layer, fall back to vision" (which would mask the real error
    // behind an unrelated one).
    let textLayer: { text: string; pages: number } | null = null;
    try {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: ctx.content });
      try {
        const data = await parser.getText();
        if (data.text.trim().length > 100) {
          textLayer = { text: data.text, pages: data.total };
        }
      } finally {
        await parser.destroy();
      }
    } catch (e) {
      // pdf-parse throws on encrypted/corrupt/truncated PDFs — fall through to vision,
      // which will itself raise a clear ExtractorError if it also can't proceed.
      if (isTerminalPdfError(e)) {
        throw new ExtractorError(`PDF could not be read: ${errMessage(e)}`, { cause: e });
      }
    }

    if (textLayer) {
      return extractFromText(ctx, textLayer.text, textLayer.pages);
    }

    return extractViaVision(ctx);
  },
};

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isTerminalPdfError(e: unknown): boolean {
  const msg = errMessage(e).toLowerCase();
  return msg.includes("encrypt") || msg.includes("password");
}

let rasterizerAvailable: boolean | null = null;

/** pdf2pic (v3) shells out to GraphicsMagick or ImageMagick, not poppler. Detect once. */
async function checkRasterizerAvailable(): Promise<boolean> {
  if (rasterizerAvailable !== null) return rasterizerAvailable;
  for (const bin of ["gm", "magick", "convert"]) {
    try {
      await execFileAsync(bin, ["-version"]);
      rasterizerAvailable = true;
      return true;
    } catch {
      // try next
    }
  }
  rasterizerAvailable = false;
  return false;
}

async function extractFromText(ctx: ParserContext, text: string, pages: number): Promise<ExtractedQuote> {
  const systemPrompt = `You are extracting a vendor price quote from PDF text. Always respond with a single JSON object and nothing else — no prose, no markdown fences.`;

  const prompt = `The PDF has ${pages} pages.

Return a JSON object matching this exact schema (all string/number values):
{
  "currency": "INR",
  "incoterm": "EXW" | "FOB" | "CIF" | "DAP" | "DDP" | null,
  "validity_days": number | null,
  "lead_time_days": number | null,
  "vendor_stated_total": number | null,
  "lines": [
    {
      "line_no": string,  // the RFx line number this entry corresponds to, e.g. "1", "12" — look for "Line N:" style prefixes in the source text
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

  const { data: raw } = await llmJsonWithFallback<Record<string, unknown>>({
    systemPrompt,
    userContent: prompt,
    eventId: ctx.eventId,
  });

  return buildExtractedQuote(ctx, raw, PARSER_VERSION);
}

async function extractViaVision(ctx: ParserContext): Promise<ExtractedQuote> {
  if (process.env.PDF_VISION_ENABLED === "false") {
    throw new ExtractorError("PDF has no usable text layer and PDF_VISION_ENABLED=false — cannot extract");
  }
  if (!(await checkRasterizerAvailable())) {
    throw new ExtractorError(
      "PDF has no usable text layer and no PDF rasteriser (GraphicsMagick/ImageMagick) is installed — install one (e.g. `brew install graphicsmagick ghostscript`) to enable the vision fallback"
    );
  }

  const { fromBuffer } = await import("pdf2pic");
  const converter = fromBuffer(ctx.content as Buffer, {
    density: 150,
    format: "png",
    width: 1200,
    height: 1600,
  });

  let pages: Array<{ base64?: string }>;
  try {
    pages = await converter.bulk(-1, { responseType: "base64" });
  } catch (e) {
    throw new ExtractorError(`PDF rasterisation failed: ${errMessage(e)}`, { cause: e });
  }
  pages = pages.slice(0, MAX_VISION_PAGES);
  if (pages.length === 0) {
    throw new ExtractorError("PDF rasterisation produced no pages");
  }

  const imageParts = pages
    .filter((p): p is { base64: string } => typeof p.base64 === "string")
    .map(p => imageContentPart(p.base64, "image/png"));

  const systemPrompt = `You are extracting a vendor price quote from scanned PDF page images. Always respond with a single JSON object and nothing else.`;

  const { data: raw } = await llmJsonWithFallback<Record<string, unknown>>({
    useVisionModel: true,
    systemPrompt,
    userContent: [
      ...imageParts,
      {
        type: "text",
        text: `Extract the vendor price quote from these ${imageParts.length} PDF page image(s). Return JSON with the same schema as PDF text extraction (currency, incoterm, validity_days, lead_time_days, vendor_stated_total, lines[], discounts[], charges[]). If any region is illegible, set state to ILLEGIBLE and unit_price to null — do not guess.`,
      },
    ],
    eventId: ctx.eventId,
  });

  return buildExtractedQuote(ctx, raw, PARSER_VERSION + "-vision");
}

// Parse our JSON fixture format — isolated parser unit tests only.
function parseFixture(ctx: ParserContext, fixture: Record<string, unknown>): ExtractedQuote {
  if (fixture.type !== "PDF_FIXTURE") throw new Error("Not a PDF fixture");

  const textRows = fixture.textContent as Array<Record<string, unknown>>;
  const footnotes = fixture.footnotes as Array<{ page: number; text: string; bbox: Record<string, number> }>;
  const notQuotedLines = new Set<number>((fixture.notQuoted as number[]) ?? []);

  const lines: ExtractedQuoteLine[] = [];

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
