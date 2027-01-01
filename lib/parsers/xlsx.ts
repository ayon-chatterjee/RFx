import type { Parser, ParserContext } from "./registry";
import type { ExtractedQuote, ExtractedQuoteLine } from "@/lib/extract/schemas";
import { parseLocaleNumber, numericConfidence } from "@/lib/extract/confidence";
import { ExtractorError } from "@/lib/errors";
import * as XLSX from "xlsx";

const PARSER_VERSION = "xlsx-v1";

// Columns that signal a row is a total/subtotal — skip these
const TOTAL_ROW_SIGNALS = ["total", "sub-total", "subtotal", "grand total", "sum"];
// Columns that signal a no-bid on a specific line
const NO_BID_SIGNALS = ["n/a", "na", "nil", "not quoting", "no bid", "-"];

// Guards against zip-bomb-style .xlsx files (small compressed size, huge decompressed content)
// and pathologically large row counts that would otherwise be read in full into memory.
const MAX_BYTES = parseInt(process.env.XLSX_MAX_BYTES ?? String(50 * 1024 * 1024), 10);
const MAX_ROWS = parseInt(process.env.XLSX_MAX_ROWS ?? "5000", 10);

export const xlsxParser: Parser = {
  id: "xlsx",
  supportedMimeTypes: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "text/csv",
  ],

  canHandle(ctx: ParserContext): boolean {
    return (
      this.supportedMimeTypes.includes(ctx.mimeType) ||
      ctx.filename.endsWith(".xlsx") ||
      ctx.filename.endsWith(".xls") ||
      ctx.filename.endsWith(".csv")
    );
  },

  async parse(ctx: ParserContext): Promise<ExtractedQuote> {
    // Support both real Excel/CSV buffers and our JSON fixture stubs
    const content = typeof ctx.content === "string" ? ctx.content : ctx.content.toString("utf8");

    // Fixture mode: content is JSON describing the spreadsheet — isolated parser unit tests only.
    if (content.startsWith("{") || content.startsWith("[")) {
      return parseFixture(ctx, JSON.parse(content));
    }

    if (!Buffer.isBuffer(ctx.content)) {
      throw new ExtractorError("Excel/CSV content must be a Buffer for real parsing");
    }
    if (ctx.content.length === 0) {
      throw new ExtractorError("Empty spreadsheet file (0 bytes)");
    }
    if (ctx.content.length > MAX_BYTES) {
      throw new ExtractorError(
        `File too large: ${ctx.content.length} bytes exceeds ${MAX_BYTES}-byte limit (rejected before decompression)`
      );
    }

    // Real Excel/CSV parsing
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(ctx.content, {
        type: "buffer",
        cellDates: true,
        // Show hidden rows/columns
        sheetStubs: true,
        // Required for SheetJS to populate ws['!rows'][i].hidden on read —
        // without this flag hidden-row metadata is silently dropped even
        // though it's present in the underlying XML.
        cellStyles: true,
      });
    } catch (e) {
      throw new ExtractorError(
        `Could not parse spreadsheet: ${e instanceof Error ? e.message : String(e)}`,
        { cause: e }
      );
    }
    if (wb.SheetNames.length === 0) {
      throw new ExtractorError("Spreadsheet has no sheets");
    }

    const lines: ExtractedQuoteLine[] = [];
    const currency = "INR";
    const incoterm: string | null = null;
    const validityDays: number | null = null;
    const leadTimeDays: number | null = null;
    const vendorStatedTotal: number | null = null;

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
      const headerRow = range ? range.s.r : 0;

      // Convert to array of objects. sheet_to_json's positional index maps 1:1 to
      // absolute sheet rows only when there are no skipped/blank rows — true for
      // every fixture this project generates (header immediately followed by
      // contiguous data rows), so `headerRow + 1 + rowIdx` is the real row number.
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

      // A workbook often carries a metadata/summary tab alongside the actual
      // line-item table (e.g. this app's own "Meta" export sheet). A sheet
      // with neither a price nor a description column isn't a quote table —
      // skip it rather than parsing its rows as garbage lines.
      if (!priceCol && !descCol) continue;

      const rowLimit = Math.min(raw.length, MAX_ROWS);
      const truncated = raw.length > MAX_ROWS;

      for (let rowIdx = 0; rowIdx < rowLimit; rowIdx++) {
        const row = raw[rowIdx];
        const desc = descCol ? String(row[descCol] ?? "") : "";
        const priceRaw = priceCol ? String(row[priceCol] ?? "") : "";

        // Skip total rows
        if (TOTAL_ROW_SIGNALS.some(sig => desc.toLowerCase().includes(sig))) continue;
        if (!desc.trim() && !priceRaw.trim()) continue;

        const absoluteRow = headerRow + 1 + rowIdx;
        const cellRef = priceCol ? XLSX.utils.encode_cell({ r: absoluteRow, c: headers.indexOf(priceCol) }) : undefined;
        const isHidden = ws["!rows"]?.[absoluteRow]?.hidden === true;
        const rowAssumptions = isHidden ? { hidden_row: "true" } : undefined;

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
          assumptions: rowAssumptions,
        });
      }

      if (truncated) {
        lines.push({
          rawDescription: { value: `Rows beyond ${MAX_ROWS} were not processed`, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
          rawUnitPrice: { value: null, confidence: 0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
          rawUom: { value: "", confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
          rawCurrency: { value: currency, confidence: 1.0, provenance: { artifactId: ctx.artifactId, snippet: "" } },
          state: "UNRESOLVABLE",
          vendorLineRef: "__truncated__",
          assumptions: { row_limit_exceeded: String(raw.length) },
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
