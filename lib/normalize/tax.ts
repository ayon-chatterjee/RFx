/**
 * Tax normalisation — deterministic, no LLM.
 *
 * Critical distinction:
 *   CREDITABLE taxes (GST/IGST for registered buyers) → EXCLUDED from comparison basis
 *   NON-CREDITABLE taxes (BCD, anti-dumping duty, SWS, clearing charges) → INCLUDED
 *
 * This is the point most Excel comparisons get wrong.
 * We show the full split so the buyer can see both components.
 */

export interface TaxSplit {
  basicCustomsDuty: number;       // BCD: non-creditable
  antiDumpingDuty: number;        // ADD: non-creditable (if applicable)
  socialWelfareSurcharge: number; // SWS = 10% of BCD: non-creditable
  igst: number;                   // IGST on import: creditable for registered buyers
  gst: number;                    // Domestic GST: creditable
  clearingAndHandling: number;    // Non-creditable
  totalNonCreditable: number;     // Sum of non-creditable items
  totalCreditable: number;        // Sum of creditable items
  comparisonBasis: number;        // value + totalNonCreditable (what we compare)
}

// BCD rates by HS code chapter (illustrative — production would use full tariff schedule)
const BCD_BY_CHAPTER: Record<string, number> = {
  "39": 0.10,   // Plastics
  "44": 0.15,   // Wood
  "48": 0.10,   // Paper / paperboard
  "72": 0.10,   // Steel
  "73": 0.10,   // Steel articles
  "84": 0.075,  // Machinery
  "85": 0.075,  // Electrical equipment
};

// Known anti-dumping duty codes
const ANTI_DUMPING_CODES: Record<string, number> = {
  "3921.90": 0.02, // Certain plastic plates from China (illustrative)
};

const SWS_RATE = 0.10; // Social Welfare Surcharge = 10% on BCD

export function computeTaxSplit(
  cifValueInr: number,
  hsCode: string | null,
  originCountry: string,
  buyerIsGstRegistered: boolean = true,
): TaxSplit {
  // Domestic: only GST applies (creditable)
  if (originCountry === "IN") {
    const gstRate = 0.18; // Assume 18% GST for packaging; production uses actual classification
    const gst = cifValueInr * gstRate;
    return {
      basicCustomsDuty: 0,
      antiDumpingDuty: 0,
      socialWelfareSurcharge: 0,
      igst: 0,
      gst: buyerIsGstRegistered ? gst : gst,
      clearingAndHandling: 0,
      totalNonCreditable: 0,
      totalCreditable: buyerIsGstRegistered ? gst : 0,
      comparisonBasis: cifValueInr, // GST creditable → excluded
    };
  }

  // Import: compute BCD, SWS, ADD, IGST
  const chapter = hsCode?.slice(0, 2) ?? "";
  const bcdRate = BCD_BY_CHAPTER[chapter] ?? 0.10; // default 10%
  const bcd = cifValueInr * bcdRate;

  const addRate = hsCode ? (ANTI_DUMPING_CODES[hsCode] ?? 0) : 0;
  const add = cifValueInr * addRate;

  const sws = bcd * SWS_RATE; // SWS on BCD only

  // IGST base = CIF + BCD + SWS + ADD
  const igstBase = cifValueInr + bcd + sws + add;
  const igstRate = 0.18; // standard rate; production uses HS-code classification
  const igst = igstBase * igstRate;

  const clearingAndHandling = cifValueInr * 0.01; // ~1% (standard estimate)

  const totalNonCreditable = bcd + add + sws + clearingAndHandling;
  const totalCreditable = buyerIsGstRegistered ? igst : 0;

  return {
    basicCustomsDuty: bcd,
    antiDumpingDuty: add,
    socialWelfareSurcharge: sws,
    igst,
    gst: 0,
    clearingAndHandling,
    totalNonCreditable,
    totalCreditable,
    comparisonBasis: cifValueInr + totalNonCreditable,
  };
}

// Compute GST rate for a domestic supply (simplified)
export function domesticGstRate(_hsCode: string | null): number {
  return 0.18; // Production: full HSN-based rate lookup
}
