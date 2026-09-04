/**
 * Normalisation eval suite — validates landed cost against ground_truth.csv.
 * Reports: within ±0.5% of ground truth, tax split correctness, FX pinning.
 */
import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { applyFx, FIXTURE_FX_RATES } from "@/lib/normalize/fx";
import { computeTaxSplit } from "@/lib/normalize/tax";
import { normaliseToDAP } from "@/lib/normalize/incoterm";
import { applyDiscounts } from "@/lib/normalize/discount";
import { convertWithPackSize, normaliseUom } from "@/lib/normalize/uom";
import { parseLocaleNumber } from "@/lib/extract/confidence";

const FIXTURE_DIR = path.join(process.cwd(), "fixtures");

interface GroundTruthLine {
  rfxLineNo: number;
  vendorId: string;
  rawPrice: number | null;
  rawCurrency: string;
  incoterm: string;
  state: string;
  landed_inr: number | null;
  fxRate?: number;
}

interface GroundTruth {
  lines: GroundTruthLine[];
  fxRates: Record<string, number>;
  meta: Record<string, { country: string; currency: string; incoterm: string; freight: number; discountRate: number }>;
}

let gt: GroundTruth;
let qtyByLineNo: Map<number, number>;

const TOLERANCE = 0.005; // ±0.5%

beforeAll(() => {
  gt = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "ground_truth.json"), "utf8"));
  const inbox = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "inbox.json"), "utf8"));
  qtyByLineNo = new Map(
    (inbox.rfxLines as Array<{ lineNo: number; qty: number }>).map(l => [l.lineNo, l.qty])
  );
});

// meta.freight is this vendor's total freight divided across the lines they
// quote (see generate-dataset.ts vendorMeta) — computeLandedCost() further
// divides that per-line share by the line's own quantity to get true
// per-unit freight. Mirror that exact step here or these E2E checks drift
// from ground truth the moment freight allocation changes.
function perUnitFreight(freightShare: number, lineNo: number): number {
  const qty = qtyByLineNo.get(lineNo) ?? 1;
  return qty > 0 ? freightShare / qty : 0;
}

// ── FX conversion ─────────────────────────────────────────────────────────

describe("FX normalisation", () => {
  it("1 CNY → INR uses pinned fixture rate", () => {
    const result = applyFx(1, "CNY", null, null);
    expect(result.rate).toBe(FIXTURE_FX_RATES.CNY.rate);
    expect(result.inrValue).toBe(FIXTURE_FX_RATES.CNY.rate);
  });

  it("1 EUR → INR uses pinned fixture rate", () => {
    const result = applyFx(1, "EUR", null, null);
    expect(result.rate).toBe(FIXTURE_FX_RATES.EUR.rate);
  });

  it("stored rate takes precedence over fixture rate", () => {
    const customRate = 12.5;
    const result = applyFx(100, "CNY", customRate, new Date());
    expect(result.rate).toBe(customRate);
    expect(result.inrValue).toBe(1250);
  });

  it("INR → INR returns value unchanged", () => {
    const result = applyFx(1000, "INR", null, null);
    expect(result.inrValue).toBe(1000);
    expect(result.rate).toBe(1);
  });

  it("unknown currency throws (never defaults to 0)", () => {
    expect(() => applyFx(100, "XYZ", null, null)).toThrow();
  });
});

// ── UoM conversion ────────────────────────────────────────────────────────

describe("UoM conversion", () => {
  it("same UoM: returns value unchanged", () => {
    const result = convertWithPackSize(100, "PCS", "PCS", null);
    expect(result.convertedValue).toBe(100);
    expect(result.unresolvable).toBe(false);
  });

  it("KG → G: known factor", () => {
    const result = convertWithPackSize(1, "KG", "G", null);
    expect(result.convertedValue).toBe(1000);
    expect(result.unresolvable).toBe(false);
  });

  it("BAG → PCS without pack size: UNRESOLVABLE (no default assumption)", () => {
    const result = convertWithPackSize(100, "BAG", "PCS", null);
    expect(result.unresolvable).toBe(true);
    expect(result.convertedValue).toBeNull();
    expect(result.reason).toBeTruthy();
  });

  it("BAG → PCS with pack size: correct conversion", () => {
    const result = convertWithPackSize(500, "BAG", "PCS", 100);
    expect(result.convertedValue).toBe(5); // 500/100
    expect(result.unresolvable).toBe(false);
  });

  it("normalises UoM aliases correctly", () => {
    expect(normaliseUom("pcs")).toBe("PCS");
    expect(normaliseUom("kilogram")).toBe("KG");
    expect(normaliseUom("meter")).toBe("MTR");
    expect(normaliseUom("sheets")).toBe("SHT");
  });
});

// ── Tax split ─────────────────────────────────────────────────────────────

describe("Tax split correctness", () => {
  it("domestic INR: GST is creditable, comparison basis = pre-GST price", () => {
    const split = computeTaxSplit(1000, "4819.10", "IN", true);
    expect(split.basicCustomsDuty).toBe(0);
    expect(split.igst).toBe(0);
    expect(split.gst).toBeGreaterThan(0); // 18% GST
    expect(split.comparisonBasis).toBe(1000); // creditable → excluded
  });

  it("overseas import: BCD and SWS are non-creditable → included in comparison basis", () => {
    const split = computeTaxSplit(1000, "4819.10", "CN", true);
    expect(split.basicCustomsDuty).toBeGreaterThan(0);
    expect(split.socialWelfareSurcharge).toBeGreaterThan(0);
    expect(split.comparisonBasis).toBeGreaterThan(1000); // non-creditable adds cost
  });

  it("IGST on imports is creditable → not in comparison basis", () => {
    const split = computeTaxSplit(1000, "3919.10", "CN", true);
    // comparisonBasis = CIF + BCD + SWS + clearingAndHandling (not IGST)
    const expectedBasis = 1000 + split.basicCustomsDuty + split.socialWelfareSurcharge + split.clearingAndHandling;
    expect(split.comparisonBasis).toBeCloseTo(expectedBasis, 2);
  });

  it("anti-dumping duty applied where HS code matches", () => {
    const split = computeTaxSplit(1000, "3921.90", "CN", true);
    expect(split.antiDumpingDuty).toBeGreaterThan(0);
  });

  it("BCD rate follows HS chapter table", () => {
    const plasticsChapter = computeTaxSplit(1000, "3919.10", "CN", true);
    expect(plasticsChapter.basicCustomsDuty).toBeCloseTo(100, 0); // 10%
  });
});

// ── Incoterm normalisation ─────────────────────────────────────────────────

describe("Incoterm normalisation", () => {
  it("EXW: adds freight and insurance", () => {
    const r = normaliseToDAP(1000, "EXW", 200, 50, "CN");
    expect(r.cifEquivalent).toBe(1250);
    expect(r.includesFreight).toBe(false);
  });

  it("CIF: nothing added", () => {
    const r = normaliseToDAP(1000, "CIF", 200, 50, "DE");
    expect(r.cifEquivalent).toBe(1000);
    expect(r.includesFreight).toBe(true);
    expect(r.includesInsurance).toBe(true);
  });

  it("FOB: adds freight and insurance", () => {
    const r = normaliseToDAP(1000, "FOB", 150, 0, "CN");
    expect(r.cifEquivalent).toBe(1150);
  });

  it("DDP: flags that duty is bundled", () => {
    const r = normaliseToDAP(1000, "DDP", 0, 0, "CN");
    expect(r.includesImportDuty).toBe(true);
    expect(r.note).toMatch(/unbundled/i);
  });
});

// ── Discount scoping ──────────────────────────────────────────────────────

describe("Discount scope enforcement", () => {
  it("basket discount applies to all lines", () => {
    const discounts = [{ id: "d1", type: "PERCENTAGE", value: 3, scope: JSON.stringify({ isBasket: true }) }];
    const { finalPrice, applied } = applyDiscounts(1000, "line-1", 1, discounts);
    expect(applied.length).toBe(1);
    expect(finalPrice).toBeCloseTo(970, 1);
  });

  it("line-scoped discount does NOT apply to out-of-scope lines", () => {
    const discounts = [{ id: "d1", type: "PERCENTAGE", value: 5, scope: JSON.stringify({ lineNos: [1, 2, 3] }) }];
    const { finalPrice: f5, applied: a5 } = applyDiscounts(1000, "line-5", 5, discounts);
    expect(a5.length).toBe(0);
    expect(f5).toBe(1000);
  });

  it("line range discount: applies within range only", () => {
    const discounts = [{ id: "d1", type: "PERCENTAGE", value: 2, scope: JSON.stringify({ lineRange: "1-10" }) }];
    const { applied: aIn } = applyDiscounts(1000, "l1", 1, discounts);
    const { applied: aOut } = applyDiscounts(1000, "l11", 11, discounts);
    expect(aIn.length).toBe(1);
    expect(aOut.length).toBe(0);
  });

  it("conditional discount is never auto-applied", () => {
    const discounts = [{ id: "d1", type: "CONDITIONAL", value: 10, scope: JSON.stringify({ isBasket: true }) }];
    const { applied } = applyDiscounts(1000, "l1", 1, discounts);
    expect(applied.length).toBe(0);
  });
});

// ── End-to-end: full normalisation against ground truth ───────────────────

describe("End-to-end normalisation accuracy", () => {
  it("V1 (INR, EXW, 3% basket discount): ±0.5% vs ground truth", () => {
    const meta = gt.meta.v1;
    const v1Lines = gt.lines.filter(l => l.vendorId === "v1" && l.state === "QUOTED" && l.landed_inr !== null);

    let correct = 0;
    for (const gl of v1Lines) {
      if (gl.rawPrice === null || gl.landed_inr === null) continue;

      const { inrValue: priceInr } = applyFx(gl.rawPrice, "INR", null, null);
      const { finalPrice } = applyDiscounts(priceInr, `rfx-${gl.rfxLineNo}`, gl.rfxLineNo, [{
        id: "d1", type: "PERCENTAGE", value: meta.discountRate * 100, scope: JSON.stringify({ isBasket: true })
      }]);
      const incotermResult = normaliseToDAP(finalPrice, "EXW", perUnitFreight(meta.freight, gl.rfxLineNo), 0, "IN");
      const taxSplit = computeTaxSplit(incotermResult.cifEquivalent, null, "IN", true);
      const computed = taxSplit.comparisonBasis;

      const error = Math.abs(computed - gl.landed_inr) / gl.landed_inr;
      if (error <= TOLERANCE) correct++;
    }

    const accuracy = correct / v1Lines.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.95);
  });

  it("V4 (USD, FOB, 5% basket discount): FX applied, ±0.5% vs ground truth", () => {
    const meta = gt.meta.v4;
    const v4Lines = gt.lines.filter(l => l.vendorId === "v4" && l.state === "QUOTED" && l.landed_inr !== null);

    let correct = 0;
    for (const gl of v4Lines) {
      if (gl.rawPrice === null || gl.landed_inr === null) continue;

      const fxResult = applyFx(gl.rawPrice, "USD", null, null);
      const { finalPrice } = applyDiscounts(fxResult.inrValue, `rfx-${gl.rfxLineNo}`, gl.rfxLineNo, [{
        id: "d1", type: "PERCENTAGE", value: meta.discountRate * 100, scope: JSON.stringify({ isBasket: true })
      }]);
      const incotermResult = normaliseToDAP(finalPrice, "FOB", perUnitFreight(meta.freight, gl.rfxLineNo), 0, "CN");
      const taxSplit = computeTaxSplit(incotermResult.cifEquivalent, null, "CN", true);
      const computed = taxSplit.comparisonBasis;

      const error = Math.abs(computed - gl.landed_inr) / gl.landed_inr;
      if (error <= TOLERANCE) correct++;
    }

    const accuracy = correct / v4Lines.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.90); // slightly more lenient due to freight allocation
  });

  // Epsilon quotes lines 8 and 9 in a non-canonical pack unit (box of 50 /
  // 100 pieces) — the raw price must be divided by pack size before FX,
  // mirroring generate-dataset.ts's V5_PACK_SIZE. Line 26 (per carton, no
  // stated size) is UNRESOLVABLE, not QUOTED, so it's excluded by the filter
  // below rather than needing a tolerance check at all.
  const V5_PACK_SIZE: Record<number, number> = { 8: 50, 9: 100 };

  it("V5 (EUR, CIF): no freight added, FX applied, ±0.5% vs ground truth", () => {
    const v5Lines = gt.lines.filter(l => l.vendorId === "v5" && l.state === "QUOTED" && l.landed_inr !== null);

    let correct = 0;
    for (const gl of v5Lines) {
      if (gl.rawPrice === null || gl.landed_inr === null) continue;

      const packSize = V5_PACK_SIZE[gl.rfxLineNo] ?? 1;
      const perUnitPrice = gl.rawPrice / packSize;

      const fxResult = applyFx(perUnitPrice, "EUR", null, null);
      const incotermResult = normaliseToDAP(fxResult.inrValue, "CIF", 0, 0, "DE");
      const taxSplit = computeTaxSplit(incotermResult.cifEquivalent, null, "DE", true);
      const computed = taxSplit.comparisonBasis;

      const error = Math.abs(computed - gl.landed_inr) / gl.landed_inr;
      if (error <= TOLERANCE) correct++;
    }

    const accuracy = correct / v5Lines.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.95);
  });

  it("V5 line 26 (per carton, no stated size): UNRESOLVABLE, never guessed", () => {
    const line26 = gt.lines.find(l => l.vendorId === "v5" && l.rfxLineNo === 26);
    expect(line26?.state).toBe("UNRESOLVABLE");
    expect(line26?.landed_inr).toBeNull();
  });
});

// ── Locale-aware number parsing ────────────────────────────────────────────

describe("Locale-aware number parsing", () => {
  it("parses Indian format 1,234.56", () => {
    const { value } = parseLocaleNumber("1,234.56");
    expect(value).toBeCloseTo(1234.56, 2);
  });

  it("parses German format 1.234,56", () => {
    const { value, hadLocaleAmbiguity } = parseLocaleNumber("1.234,56");
    expect(value).toBeCloseTo(1234.56, 2);
    expect(hadLocaleAmbiguity).toBe(true);
  });

  it("parses ₹1.2L (lakh)", () => {
    const { value } = parseLocaleNumber("₹1.2L");
    expect(value).toBeCloseTo(120000, 0);
  });

  it("parses plain integer", () => {
    const { value } = parseLocaleNumber("45");
    expect(value).toBe(45);
  });

  it("returns null for non-numeric input", () => {
    const { value } = parseLocaleNumber("N/A");
    expect(value).toBeNull();
  });
});
