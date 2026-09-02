import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import XLSX from "xlsx";

const PARSER_VERSION = "xlsx-v1";

// Columns that signal a row is a total/subtotal — skip these
const TOTAL_ROW_SIGNALS = ["total", "sub-total", "subtotal", "grand total", "sum"];
// Columns that signal a no-bid on a specific line
const NO_BID_SIGNALS = ["n/a", "na", "nil", "not quoting", "no bid", "-"];

export const xlsxParser: Parser = {
  id: "xlsx",
  supportedMimeTypes: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
  ],

  canHandle(ctx: ParserContext): boolean {
    return (
      this.supportedMimeTypes.includes(ctx.mimeType) ||
      ctx.filename.endsWith(".xlsx") ||
      ctx.filename.endsWith(".xls")
    );
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    // Support both real Excel buffers and our JSON fixture stubs
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode: content is JSON describing the spreadsheet
    if (content.startsWith("{") || content.startsWith("[")) {
      return parseFixture(ctx, JSON.parse(content));
    }

    // Real Excel parsing
    const wb = XLSX.read(ctx.content as Buffer, {
      type: "buffer",
      cellDates: true,
      // Show hidden rows/columns
      sheetStubs: true,
    });

    const lines: ExtractedQuoteLine[] = [];
    let currency = "INR";
    let incoterm: string | null = null;
    let validityDays: number | null = null;
    let leadTimeDays: number | null = null;
    let vendorStatedTotal: number | null = null;

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      // Convert to array of arrays to handle merged cells
      const raw = XLSX.utils.sheet_to_json<Record<string, string>>(ws, {
        defval: "",
        raw: false,
      });

      // Try to detect header row
      const headers = raw.length > 0 ? Object.keys(raw[0]) : [];
      const priceCol = findColumn(headers, ["price", "rate", "unit price", "unit cost", "amount"]);
      const descCol = findColumn(headers, ["description", "item", "material", "product", "name"]);
      const uomCol = findColumn(headers, ["uom", "unit", "unit of measure"]);
      const lineNoCol = findColumn(headers, ["line", "line no", "s.no", "sr", "sl"]);

      for (let rowIdx = 0; rowIdx < raw.length; rowIdx++) {
        const row = raw[rowIdx];
        const desc = descCol ? String(row[descCol] ?? "") : "";
        const priceRaw = priceCol ? String(row[priceCol] ?? "") : "";

        // Skip total rows
        if (TOTAL_ROW_SIGNALS.some(sig => desc.toLowerCase().includes(sig))) continue;
        if (!desc.trim() && !priceRaw.trim()) continue;

        const cellRef = priceCol ? XLSX.utils.encode_cell({ r: rowIdx + 1, c: headers.indexOf(priceCol) }) : undefined;

        // Skip REF errors
        if (priceRaw.includes("#REF!") || priceRaw.includes("#DIV/0!")) {
          lines.push({
            rawDescription: {
              value: desc,
              confidence: 0.9,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: desc },
            },
            rawUnitPrice: {
              value: null,
              confidence: 0,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: priceRaw },
            },
            rawUom: {
              value: uomCol ? String(row[uomCol] ?? "") : "",
              confidence: 0.8,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: "" },
            },
            rawCurrency: {
              value: currency,
              confidence: 0.7,
              provenance: { artifactId: ctx.artifactId, snippet: "inferred from sheet" },
            },
            state: "ILLEGIBLE",
            vendorLineRef: lineNoCol ? String(row[lineNoCol] ?? "") : String(rowIdx + 1),
          });
          continue;
        }

        // No-bid signals
        const priceLower = priceRaw.toLowerCase().trim();
        if (NO_BID_SIGNALS.includes(priceLower)) {
          lines.push({
            rawDescription: {
              value: desc,
              confidence: 0.9,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: desc },
            },
            rawUnitPrice: {
              value: null,
              confidence: 1.0,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: priceRaw },
            },
            rawUom: {
              value: uomCol ? String(row[uomCol] ?? "") : "",
              confidence: 0.8,
              provenance: { artifactId: ctx.artifactId, cellRef, snippet: "" },
            },
            rawCurrency: {
              value: currency,
              confidence: 0.7,
              provenance: { artifactId: ctx.artifactId, snippet: "inferred from sheet" },
            },
            state: "NO_BID",
            vendorLineRef: lineNoCol ? String(row[lineNoCol] ?? "") : String(rowIdx + 1),
          });
          continue;
        }

        const { value: parsedPrice, hadLocaleAmbiguity } = parseLocaleNumber(priceRaw);

        lines.push({
          rawDescription: {
            value: desc,
            confidence: 0.9,
            provenance: { artifactId: ctx.artifactId, cellRef, snippet: desc },
          },
          rawUnitPrice: {
            value: parsedPrice,
            confidence: numericConfidence({
              rawValue: priceRaw,
              parsedValue: parsedPrice,
              hadLocaleAmbiguity,
              hadCurrencySymbol: /[₹$€£¥]/.test(priceRaw),
              hadTrailingNote: /\*|note|approx/i.test(priceRaw),
            }),
            provenance: { artifactId: ctx.artifactId, cellRef, snippet: priceRaw },
          },
          rawUom: {
            value: uomCol ? String(row[uomCol] ?? "") : "",
            confidence: 0.85,
            provenance: { artifactId: ctx.artifactId, cellRef, snippet: uomCol ? String(row[uomCol] ?? "") : "" },
          },
          rawCurrency: {
            value: currency,
            confidence: 0.8,
            provenance: { artifactId: ctx.artifactId, snippet: "inferred from sheet header" },
          },
          state: parsedPrice !== null ? "QUOTED" : "UNRESOLVABLE",
          vendorLineRef: lineNoCol ? String(row[lineNoCol] ?? "") : String(rowIdx + 1),
        });
      }
    }

    return {
      artifactId: ctx.artifactId,
      currency: { value: currency, confidence: 0.8, provenance: { artifactId: ctx.artifactId, snippet: "sheet header" } },
      incoterm: { value: incoterm, confidence: incoterm ? 0.7 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      validityDays: { value: validityDays, confidence: validityDays ? 0.8 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      leadTimeDays: { value: leadTimeDays, confidence: leadTimeDays ? 0.8 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      vendorStatedTotal: { value: vendorStatedTotal, confidence: vendorStatedTotal ? 0.9 : 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
      lines,
      parserVersion: PARSER_VERSION,
      extractedAt: new Date().toISOString(),
    };
  },
};

// Parse our JSON fixture format
function parseFixture(ctx: ParserContext, fixture: Record<string, unknown>): ExtractedQuote {
  if (fixture.type !== "EXCEL_FIXTURE") throw new Error("Not an Excel fixture");

  const sheet = (fixture.sheets as { data: Array<Record<string, unknown>>; hiddenRows: number[] }[])[0];
  const rows = sheet.data;
  const hiddenRows = new Set<number>(sheet.hiddenRows ?? []);

  const lines: ExtractedQuoteLine[] = [];

  rows.forEach((row, rowIdx) => {
    // Include hidden rows — they contain real data, just visually hidden
    const lineNo = Number(row["Line No"] ?? rowIdx + 1);
    const desc = String(row["Description"] ?? "");
    const priceRaw = row["Unit Price (₹)"];
    const uom = String(row["UoM"] ?? "");
    const cellRef = `B${rowIdx + 2}`;

    // Mark if from hidden row in assumptions (rowIdx is 0-based index into rows array)
    const assumptions: Record<string, string> = {};
    if (hiddenRows.has(rowIdx)) {
      assumptions["hidden_row"] = "true";
    }

    if (priceRaw === "" || priceRaw === null || priceRaw === undefined) {
      lines.push({
        rawDescription: { value: desc, confidence: 0.95, provenance: { artifactId: ctx.artifactId, cellRef, snippet: desc } },
        rawUnitPrice: { value: null, confidence: 0.95, provenance: { artifactId: ctx.artifactId, cellRef, snippet: "" } },
        rawUom: { value: uom, confidence: 0.95, provenance: { artifactId: ctx.artifactId, cellRef, snippet: uom } },
        rawCurrency: { value: "INR", confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "header" } },
        state: "NOT_QUOTED",
        vendorLineRef: String(lineNo),
        assumptions,
      });
      return;
    }

    const price = typeof priceRaw === "number" ? priceRaw : parseLocaleNumber(String(priceRaw)).value;
    const snippet = `Line ${lineNo}: ${desc} @ ₹${priceRaw}`;

    lines.push({
      rawDescription: { value: desc, confidence: 0.97, provenance: { artifactId: ctx.artifactId, cellRef, snippet: desc } },
      rawUnitPrice: { value: price, confidence: 0.95, provenance: { artifactId: ctx.artifactId, cellRef, snippet: snippet } },
      rawUom: { value: uom, confidence: 0.97, provenance: { artifactId: ctx.artifactId, cellRef, snippet: uom } },
      rawCurrency: { value: "INR", confidence: 0.92, provenance: { artifactId: ctx.artifactId, snippet: "column header" } },
      state: "QUOTED",
      vendorLineRef: String(lineNo),
      assumptions: Object.keys(assumptions).length > 0 ? assumptions : undefined,
    });
  });

  const discountsRaw = fixture.discounts as Array<{ type: string; value: number; scope: string; note: string }> ?? [];
  const freightRaw = fixture.freight as { value: number; currency: string } | undefined;

  return {
    artifactId: ctx.artifactId,
    currency: { value: "INR", confidence: 0.95, provenance: { artifactId: ctx.artifactId, snippet: "column header" } },
    incoterm: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
    validityDays: { value: Number(fixture.validity_days ?? 30), confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "footer" } },
    leadTimeDays: { value: Number(fixture.lead_time_working_days ?? 7), confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "footer" } },
    vendorStatedTotal: {
      value: fixture.vendor_stated_total as number ?? null,
      confidence: 0.85,
      provenance: { artifactId: ctx.artifactId, snippet: "total row" },
    },
    lines,
    discounts: discountsRaw.map(d => ({
      type: d.type as "PERCENTAGE" | "FIXED" | "CONDITIONAL",
      value: { value: d.value, confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: d.note ?? "" } },
      scope: d.scope,
      note: { value: d.note ?? "", confidence: 0.85, provenance: { artifactId: ctx.artifactId, snippet: d.note ?? "" } },
    })),
    charges: freightRaw ? [{
      type: "FREIGHT" as const,
      value: { value: freightRaw.value, confidence: 0.9, provenance: { artifactId: ctx.artifactId, snippet: "freight row" } },
      scope: undefined,
    }] : [],
    parserVersion: PARSER_VERSION,
    extractedAt: new Date().toISOString(),
  };
}

function findColumn(headers: string[], candidates: string[]): string | undefined {
  for (const h of headers) {
    const hl = h.toLowerCase();
    if (candidates.some(c => hl.includes(c))) return h;
  }
  return undefined;
}
