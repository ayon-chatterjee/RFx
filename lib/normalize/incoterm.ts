/**
 * Incoterm normalisation to delivered-at-location (DAP equivalent).
 * Components are kept separate so the buyer can see them.
 */

export type IncotermCode = "EXW" | "FCA" | "FAS" | "FOB" | "CFR" | "CIF" | "CPT" | "CIP" | "DAT" | "DAP" | "DDP";

export interface IncotermNormalisation {
  incotermCode: IncotermCode;
  // What the vendor's price covers
  includesFreight: boolean;
  includesInsurance: boolean;
  includesImportDuty: boolean;
  includesImportClearance: boolean;
  // What we add to make it DAP-equivalent
  freightAdded: number;
  insuranceAdded: number;
  // Total DAP-equivalent CIF value for duty computation
  cifEquivalent: number;
  note: string;
}

/**
 * Normalise a quoted price to a CIF-equivalent value at destination port.
 * Freight/insurance must be provided from the Charges table or as estimates.
 */
export function normaliseToDAP(
  quotedPrice: number,
  incoterm: IncotermCode,
  freightInr: number,      // actual freight if known, else 0
  insuranceInr: number,    // actual insurance if known, else 0
  originCountry: string,
): IncotermNormalisation {
  const isImport = originCountry !== "IN";

  switch (incoterm) {
    case "EXW":
    case "FCA":
    case "FAS":
      // Buyer arranges all freight and insurance from seller's premises/FAS
      return {
        incotermCode: incoterm,
        includesFreight: false,
        includesInsurance: false,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: freightInr,
        insuranceAdded: insuranceInr,
        cifEquivalent: quotedPrice + freightInr + insuranceInr,
        note: `${incoterm}: added freight ₹${freightInr.toFixed(0)} + insurance ₹${insuranceInr.toFixed(0)}`,
      };

    case "FOB":
      // Seller loads at origin port; buyer pays main freight + insurance
      return {
        incotermCode: incoterm,
        includesFreight: false,
        includesInsurance: false,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: freightInr,
        insuranceAdded: insuranceInr,
        cifEquivalent: quotedPrice + freightInr + insuranceInr,
        note: `FOB: added main freight ₹${freightInr.toFixed(0)} + insurance ₹${insuranceInr.toFixed(0)}`,
      };

    case "CFR":
      // Seller pays freight to destination port; buyer pays insurance + import
      return {
        incotermCode: incoterm,
        includesFreight: true,
        includesInsurance: false,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: 0,
        insuranceAdded: insuranceInr,
        cifEquivalent: quotedPrice + insuranceInr,
        note: `CFR: freight included; added insurance ₹${insuranceInr.toFixed(0)}`,
      };

    case "CIF":
    case "CIP":
      // Seller pays freight + insurance to destination; buyer pays import
      return {
        incotermCode: incoterm,
        includesFreight: true,
        includesInsurance: true,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: 0,
        insuranceAdded: 0,
        cifEquivalent: quotedPrice,
        note: `${incoterm}: freight and insurance included`,
      };

    case "DAT":
    case "DAP":
      // Seller delivers to named place; buyer pays import duty
      return {
        incotermCode: incoterm,
        includesFreight: true,
        includesInsurance: true,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: 0,
        insuranceAdded: 0,
        cifEquivalent: quotedPrice,
        note: `${incoterm}: delivered to destination, duty not included`,
      };

    case "DDP":
      // All inclusive including import duty — but duty is non-creditable so we must unbundle
      return {
        incotermCode: incoterm,
        includesFreight: true,
        includesInsurance: true,
        includesImportDuty: true,
        includesImportClearance: true,
        freightAdded: 0,
        insuranceAdded: 0,
        cifEquivalent: quotedPrice, // duty already embedded — flag for buyer review
        note: `DDP: import duty bundled in price — must be unbundled to ensure correct tax treatment`,
      };

    default:
      return {
        incotermCode: incoterm,
        includesFreight: false,
        includesInsurance: false,
        includesImportDuty: false,
        includesImportClearance: false,
        freightAdded: freightInr,
        insuranceAdded: insuranceInr,
        cifEquivalent: quotedPrice + freightInr + insuranceInr,
        note: `Unknown incoterm "${incoterm}" — treated as EXW`,
      };
  }
}
