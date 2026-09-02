import { z } from "zod";

// Every extracted scalar must carry provenance. A value without it fails validation.
export const ProvenanceSchema = z.object({
  artifactId: z.string(),
  page: z.number().optional(),
  cellRef: z.string().optional(),   // e.g. "B12" for Excel
  bbox: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
  snippet: z.string().max(500),     // verbatim source text
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

// Wrapper for every extracted primitive
export function extractedField<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema,
    confidence: z.number().min(0).max(1),
    provenance: ProvenanceSchema,
  });
}

export const ExtractedStringSchema = extractedField(z.string());
export const ExtractedNumberSchema = extractedField(z.number());
export const ExtractedNullableNumberSchema = extractedField(z.number().nullable());

export type ExtractedString = z.infer<typeof ExtractedStringSchema>;
export type ExtractedNumber = z.infer<typeof ExtractedNumberSchema>;
export type ExtractedNullableNumber = z.infer<typeof ExtractedNullableNumberSchema>;

// QuoteLine as extracted from a vendor document
export const ExtractedQuoteLineSchema = z.object({
  rawDescription: ExtractedStringSchema,
  rawUnitPrice: extractedField(z.number().nullable()),
  rawUom: ExtractedStringSchema,
  rawCurrency: ExtractedStringSchema,
  // The line state determined at extraction time
  state: z.enum(["QUOTED", "NOT_QUOTED", "NO_BID", "ILLEGIBLE", "CONFLICTED", "UNRESOLVABLE"]),
  // Optional vendor-side line reference (row number, cell)
  vendorLineRef: z.string().optional(),
  // Assumptions made during extraction (e.g., "currency inferred from header")
  assumptions: z.record(z.string()).optional(),
});
export type ExtractedQuoteLine = z.infer<typeof ExtractedQuoteLineSchema>;

// Full extracted quote from a single artifact
export const ExtractedQuoteSchema = z.object({
  artifactId: z.string(),
  vendorId: z.string().optional(),
  currency: ExtractedStringSchema,
  incoterm: extractedField(z.string().nullable()),
  validityDays: extractedField(z.number().nullable()),
  leadTimeDays: extractedField(z.number().nullable()),
  vendorStatedTotal: extractedField(z.number().nullable()),
  lines: z.array(ExtractedQuoteLineSchema),
  discounts: z.array(z.object({
    type: z.enum(["PERCENTAGE", "FIXED", "CONDITIONAL"]),
    value: ExtractedNumberSchema,
    scope: z.string(),            // JSON of discount scope
    note: ExtractedStringSchema,
  })).optional(),
  charges: z.array(z.object({
    type: z.enum(["FREIGHT", "TOOLING", "DUTY", "CLEARING", "INSURANCE", "OTHER"]),
    value: ExtractedNumberSchema,
    scope: z.string().optional(),
  })).optional(),
  parserVersion: z.string(),
  extractedAt: z.string().datetime(),
});
export type ExtractedQuote = z.infer<typeof ExtractedQuoteSchema>;

// Classification result for an artifact
export const ClassificationSchema = z.object({
  artifactId: z.string(),
  classifiedAs: z.enum(["EXCEL", "PDF", "WORD", "IMAGE", "PROSE"]),
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
});
export type Classification = z.infer<typeof ClassificationSchema>;

// Supersession detection result
export const SupersessionSchema = z.object({
  messageId: z.string(),
  supersedesId: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  signals: z.array(z.string()),
});
export type Supersession = z.infer<typeof SupersessionSchema>;
