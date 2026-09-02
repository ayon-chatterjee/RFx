/**
 * UoM conversion — deterministic, no LLM.
 * Only converts when the factor is known and unambiguous.
 * Unknown pack size returns UNRESOLVABLE with a stated reason.
 */

export interface UomConversionResult {
  convertedValue: number | null;
  factor: number | null;
  fromUom: string;
  toUom: string;
  unresolvable: boolean;
  reason?: string;
}

// Known conversion factors: from → to → factor (multiply from-value by factor to get to-value)
const CONVERSION_TABLE: Record<string, Record<string, number>> = {
  KG: { G: 1000, LB: 2.20462, OZ: 35.274, MT: 0.001 },
  G: { KG: 0.001, LB: 0.00220462, OZ: 0.035274 },
  LB: { KG: 0.453592, G: 453.592, OZ: 16 },
  OZ: { KG: 0.0283495, G: 28.3495, LB: 0.0625 },
  MT: { KG: 1000, G: 1000000 },
  MTR: { CM: 100, MM: 1000, FT: 3.28084, IN: 39.3701 },
  CM: { MTR: 0.01, MM: 10, IN: 0.393701 },
  MM: { MTR: 0.001, CM: 0.1, IN: 0.0393701 },
  FT: { MTR: 0.3048, IN: 12 },
  IN: { MTR: 0.0254, CM: 2.54, MM: 25.4, FT: 0.0833333 },
  SQM: { SQFT: 10.7639, SQCM: 10000 },
  SQFT: { SQM: 0.0929, SQIN: 144 },
  L: { ML: 1000, GAL: 0.264172 },
  ML: { L: 0.001 },
};

const UOM_ALIASES: Record<string, string> = {
  pcs: "PCS", pc: "PCS", piece: "PCS", pieces: "PCS", nos: "PCS", no: "PCS",
  roll: "ROLL", rolls: "ROLL", rll: "ROLL",
  bag: "BAG", bags: "BAG",
  kg: "KG", kgs: "KG", kilogram: "KG", kilograms: "KG",
  g: "G", gm: "G", gms: "G", gram: "G", grams: "G",
  lb: "LB", lbs: "LB", pound: "LB", pounds: "LB",
  oz: "OZ", ounce: "OZ",
  mt: "MT", mts: "MT", tonne: "MT", metric_ton: "MT",
  mtr: "MTR", m: "MTR", meter: "MTR", metre: "MTR", meters: "MTR",
  cm: "CM", centimeter: "CM", centimetre: "CM",
  mm: "MM", millimeter: "MM", millimetre: "MM",
  ft: "FT", feet: "FT", foot: "FT",
  "in": "IN", inch: "IN", inches: "IN",
  sqm: "SQM", "sq.m": "SQM", "m2": "SQM",
  sqft: "SQFT", "sq.ft": "SQFT",
  sht: "SHT", sheet: "SHT", sheets: "SHT",
  pkt: "PKT", packet: "PKT", packets: "PKT",
  l: "L", ltr: "L", litre: "L", liter: "L",
  ml: "ML", milliliter: "ML",
};

export function normaliseUom(uom: string): string {
  return UOM_ALIASES[uom.toLowerCase().trim()] ?? uom.toUpperCase().trim();
}

export function convertUom(
  value: number,
  fromUom: string,
  toUom: string,
): UomConversionResult {
  const from = normaliseUom(fromUom);
  const to = normaliseUom(toUom);

  if (from === to) {
    return { convertedValue: value, factor: 1, fromUom: from, toUom: to, unresolvable: false };
  }

  // Same base unit family?
  const direct = CONVERSION_TABLE[from]?.[to];
  if (direct !== undefined) {
    return { convertedValue: value * direct, factor: direct, fromUom: from, toUom: to, unresolvable: false };
  }

  // Try reverse
  const reverse = CONVERSION_TABLE[to]?.[from];
  if (reverse !== undefined) {
    const factor = 1 / reverse;
    return { convertedValue: value * factor, factor, fromUom: from, toUom: to, unresolvable: false };
  }

  // Cannot convert — different families (e.g. ROLL → PCS requires pack size)
  return {
    convertedValue: null,
    factor: null,
    fromUom: from,
    toUom: to,
    unresolvable: true,
    reason: `Cannot convert ${from} to ${to}: unknown conversion factor. If vendor quotes per ${from} and RFx requires ${to}, pack size must be specified.`,
  };
}

// Convert a per-unit price when pack size is known
export function convertWithPackSize(
  unitPrice: number,
  vendorUom: string,
  rfxUom: string,
  packSize: number | null,
): UomConversionResult {
  const from = normaliseUom(vendorUom);
  const to = normaliseUom(rfxUom);

  if (from === to) {
    return { convertedValue: unitPrice, factor: 1, fromUom: from, toUom: to, unresolvable: false };
  }

  // Try standard conversion first
  const standard = convertUom(unitPrice, from, to);
  if (!standard.unresolvable) return standard;

  // Need pack size for family change (e.g. BAG → PCS, ROLL → MTR)
  if (packSize === null || packSize <= 0) {
    return {
      convertedValue: null,
      factor: null,
      fromUom: from,
      toUom: to,
      unresolvable: true,
      reason: `Pack size required to convert ${from} to ${to} but not specified. Cannot assume pack size — value flagged UNRESOLVABLE.`,
    };
  }

  // Vendor quotes per BAG of N PCS → price per PCS = bagPrice / packSize
  return {
    convertedValue: unitPrice / packSize,
    factor: 1 / packSize,
    fromUom: from,
    toUom: to,
    unresolvable: false,
  };
}
