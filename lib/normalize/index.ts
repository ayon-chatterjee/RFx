/**
 * Normalisation engine entry point — deterministic, no LLM.
 * Input: QuoteLine + Quote + RfxLine + Discounts + Charges
 * Output: normalizedLandedCost (INR, net creditable taxes)
 *
 * Non-negotiable rule: The LLM never performs arithmetic.
 * All computation here. No exceptions.
 */

import { PrismaClient } from "@prisma/client";
import { applyFx, FIXTURE_FX_RATES } from "./fx";
import { computeTaxSplit } from "./tax";
import { normaliseToDAP, type IncotermCode } from "./incoterm";
import { applyDiscounts } from "./discount";
import { convertWithPackSize } from "./uom";
import { runGuardrails, worstResult } from "@/lib/guardrails/index";
import type { PriceCheck } from "@/lib/guardrails/outlier";

const db = new PrismaClient();

// Below this many other vendors quoting the same line, a "peer median" isn't
// meaningful — two vendors on a line is normal price variance, not a signal.
const MIN_PEERS_FOR_OUTLIER_CHECK = 2;

export interface NormalisedLine {
  quoteLineId: string;
  rfxLineId: string;
  normalizedLandedCost: number | null;
  state: string;
  // Breakdown for transparency
  breakdown: LineBreakdown;
}

export interface LineBreakdown {
  rawUnitPrice: number | null;
  rawCurrency: string;
  fxRate: number | null;
  fxRateDate: string | null;
  priceInrPreDiscount: number | null;
  discountsApplied: Array<{ type: string; value: number; amountDeducted: number }>;
  priceInrPostDiscount: number | null;
  freightAllocated: number;
  insuranceAllocated: number;
  incotermCode: string;
  cifEquivalentInr: number | null;
  basicCustomsDuty: number;
  antiDumpingDuty: number;
  socialWelfareSurcharge: number;
  clearingAndHandling: number;
  igst: number;
  gst: number;
  // The basis we compare on
  comparisonBasisInr: number | null;
  // Vendor's stated total vs our computed total
  vendorStatedUnitTotal: number | null;
  computedVsStatedDelta: number | null;
  assumptions: string[];
  unresolvableReasons: string[];
}

export async function normaliseQuote(eventId: string, quoteId: string): Promise<NormalisedLine[]> {
  const quote = await db.quote.findUniqueOrThrow({
    where: { id: quoteId },
    include: {
      lines: { include: { rfxLine: true } },
      discounts: true,
      charges: true,
      vendor: true,
      event: true,
    },
  });

  const results: NormalisedLine[] = [];

  // Total freight charge for this quote (allocate per-line by quantity or equally)
  const freightCharge = quote.charges.find(c => c.type === "FREIGHT");
  const totalLines = quote.lines.filter(l => l.state === "QUOTED" && l.rawUnitPrice !== null).length;
  const freightPerLine = freightCharge && totalLines > 0
    ? applyFx(freightCharge.value, quote.currency, quote.fxRate, quote.fxRateDate).inrValue / totalLines
    : 0;

  for (const ql of quote.lines) {
    if (ql.state !== "QUOTED" || !ql.rfxLine) {
      // Not quoted / no rfx line: pass through
      results.push({
        quoteLineId: ql.id,
        rfxLineId: ql.rfxLineId ?? "",
        normalizedLandedCost: null,
        state: ql.state,
        breakdown: emptyBreakdown(ql.rawCurrency ?? ""),
      });
      continue;
    }

    const rfx = ql.rfxLine;
    const assumptions: string[] = [];
    const unresolvableReasons: string[] = [];

    // ── 1. Raw price guard ─────────────────────────────────────────────────
    if (ql.rawUnitPrice === null) {
      results.push({
        quoteLineId: ql.id,
        rfxLineId: rfx.id,
        normalizedLandedCost: null,
        state: "UNRESOLVABLE",
        breakdown: { ...emptyBreakdown(ql.rawCurrency ?? ""), unresolvableReasons: ["raw unit price is null"] },
      });
      continue;
    }

    // ── 2. UoM conversion ─────────────────────────────────────────────────
    const uomResult = convertWithPackSize(
      ql.rawUnitPrice,
      ql.rawUom ?? rfx.uom,
      rfx.uom,
      rfx.packSize ?? null,
    );

    if (uomResult.unresolvable) {
      unresolvableReasons.push(uomResult.reason ?? "UoM conversion failed");
      await db.quoteLine.update({ where: { id: ql.id }, data: { state: "UNRESOLVABLE" } });
      await db.exception.create({
        data: {
          eventId,
          quoteLineId: ql.id,
          rfxLineId: rfx.id,
          type: "UNRESOLVABLE_UOM",
          reason: uomResult.reason ?? "",
          status: "OPEN",
        },
      });
      results.push({
        quoteLineId: ql.id,
        rfxLineId: rfx.id,
        normalizedLandedCost: null,
        state: "UNRESOLVABLE",
        breakdown: { ...emptyBreakdown(ql.rawCurrency ?? ""), unresolvableReasons },
      });
      continue;
    }

    const priceInVendorCurrency = uomResult.convertedValue!;
    if (uomResult.factor !== 1 && uomResult.factor !== null) {
      assumptions.push(`UoM converted ${ql.rawUom}→${rfx.uom} (factor: ${uomResult.factor})`);
    }

    // ── 3. FX conversion ──────────────────────────────────────────────────
    const currency = ql.rawCurrency || quote.currency;
    let fxResult;
    try {
      fxResult = applyFx(priceInVendorCurrency, currency, quote.fxRate, quote.fxRateDate);
    } catch (err) {
      unresolvableReasons.push(String(err));
      results.push({
        quoteLineId: ql.id,
        rfxLineId: rfx.id,
        normalizedLandedCost: null,
        state: "UNRESOLVABLE",
        breakdown: { ...emptyBreakdown(currency), unresolvableReasons },
      });
      continue;
    }

    if (currency !== "INR") {
      assumptions.push(`FX: 1 ${currency} = ₹${fxResult.rate} (${fxResult.rateDate.toISOString().slice(0, 10)})`);
      // Pin rate on quote if not already pinned
      if (!quote.fxRate) {
        const fixtureRate = FIXTURE_FX_RATES[currency.toUpperCase()];
        if (fixtureRate) {
          await db.quote.update({
            where: { id: quoteId },
            data: { fxRate: fixtureRate.rate, fxRateDate: new Date(fixtureRate.date) },
          });
        }
      }
    }

    const priceInrPreDiscount = fxResult.inrValue;

    // ── 4. Discounts (scope-enforced) ──────────────────────────────────────
    const { finalPrice: priceInrPostDiscount, applied: discountsApplied } = applyDiscounts(
      priceInrPreDiscount,
      rfx.id,
      rfx.lineNo,
      quote.discounts,
    );

    if (discountsApplied.length > 0) {
      assumptions.push(`Discounts applied: ${discountsApplied.map(d => `${d.value}% (${d.type})`).join(", ")}`);
    }

    // ── 5. Incoterm normalisation ──────────────────────────────────────────
    const incotermCode = (quote.incoterm || "EXW") as IncotermCode;
    const freightInr = freightPerLine; // freight allocated per line
    const insuranceInr = 0; // assume 0 unless specified (flag assumption)
    if (insuranceInr === 0) assumptions.push("Insurance assumed 0 (not specified)");

    const incotermResult = normaliseToDAP(
      priceInrPostDiscount,
      incotermCode,
      freightInr,
      insuranceInr,
      quote.vendor.country,
    );
    assumptions.push(incotermResult.note);

    const cifEquivalentInr = incotermResult.cifEquivalent;

    // ── 6. Tax (split creditable / non-creditable) ─────────────────────────
    const taxSplit = computeTaxSplit(
      cifEquivalentInr,
      rfx.hsCode ?? null,
      quote.vendor.country,
      true, // buyer is GST registered
    );

    // ── 7. Final landed cost = CIF + non-creditable taxes ─────────────────
    const normalizedLandedCost = taxSplit.comparisonBasis;

    // ── 8. Reconcile vs vendor stated total ────────────────────────────────
    const vendorStatedUnit = ql.rawUnitPrice; // raw price, not yet converted
    const computedVsStatedDelta = vendorStatedUnit !== null
      ? Math.abs(priceInrPreDiscount - applyFx(vendorStatedUnit, currency, quote.fxRate, quote.fxRateDate).inrValue)
      : null;

    // ── 9. Persist ─────────────────────────────────────────────────────────
    await db.quoteLine.update({
      where: { id: ql.id },
      data: {
        normalizedLandedCost,
        assumptions: JSON.stringify({ notes: assumptions, unresolvable: unresolvableReasons }),
      },
    });

    // Outlier check: record for guardrail
    results.push({
      quoteLineId: ql.id,
      rfxLineId: rfx.id,
      normalizedLandedCost,
      state: "QUOTED",
      breakdown: {
        rawUnitPrice: ql.rawUnitPrice,
        rawCurrency: currency,
        fxRate: fxResult.rate,
        fxRateDate: fxResult.rateDate.toISOString().slice(0, 10),
        priceInrPreDiscount,
        discountsApplied: discountsApplied.map(d => ({ type: d.type, value: d.value, amountDeducted: d.amountDeducted })),
        priceInrPostDiscount,
        freightAllocated: freightInr,
        insuranceAllocated: insuranceInr,
        incotermCode: incotermCode,
        cifEquivalentInr,
        basicCustomsDuty: taxSplit.basicCustomsDuty,
        antiDumpingDuty: taxSplit.antiDumpingDuty,
        socialWelfareSurcharge: taxSplit.socialWelfareSurcharge,
        clearingAndHandling: taxSplit.clearingAndHandling,
        igst: taxSplit.igst,
        gst: taxSplit.gst,
        comparisonBasisInr: normalizedLandedCost,
        vendorStatedUnitTotal: vendorStatedUnit,
        computedVsStatedDelta,
        assumptions,
        unresolvableReasons,
      },
    });
  }

  return results;
}

/**
 * Compares this quote's normalised line costs against the peer median across
 * all other current quotes for the same event/line, and records OUTLIER
 * exceptions for anything statistically out of band (outlier.ts: >3x or
 * <1/3x peer median). Deterministic — the guardrail only sees numbers this
 * function computed, never raw LLM output.
 */
export async function runOutlierCheck(eventId: string, quoteId: string, results: NormalisedLine[]): Promise<void> {
  const quotedLines = results.filter(r => r.state === "QUOTED" && r.normalizedLandedCost !== null && r.rfxLineId);
  if (quotedLines.length === 0) return;

  const rfxLineIds = quotedLines.map(r => r.rfxLineId);
  const peerLines = await db.quoteLine.findMany({
    where: {
      rfxLineId: { in: rfxLineIds },
      state: "QUOTED",
      normalizedLandedCost: { not: null },
      quote: { eventId, isCurrent: true, id: { not: quoteId } },
    },
    select: { rfxLineId: true, normalizedLandedCost: true },
  });

  const peersByLine = new Map<string, number[]>();
  for (const p of peerLines) {
    if (!p.rfxLineId || p.normalizedLandedCost === null) continue;
    const arr = peersByLine.get(p.rfxLineId) ?? [];
    arr.push(p.normalizedLandedCost);
    peersByLine.set(p.rfxLineId, arr);
  }

  const quote = await db.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { vendor: true } });
  const rfxLines = await db.rfxLine.findMany({ where: { id: { in: rfxLineIds } } });
  const rfxLineById = new Map(rfxLines.map(l => [l.id, l]));

  const outlierChecks: PriceCheck[] = [];
  for (const line of quotedLines) {
    const peers = peersByLine.get(line.rfxLineId) ?? [];
    if (peers.length < MIN_PEERS_FOR_OUTLIER_CHECK) continue;
    const peerMedian = median(peers);
    if (peerMedian <= 0) continue;
    const price = line.normalizedLandedCost!;
    outlierChecks.push({
      lineNo: rfxLineById.get(line.rfxLineId)?.lineNo ?? 0,
      vendorId: quote.vendorId,
      price,
      peerMedian,
      ratio: price / peerMedian,
    });
  }

  if (outlierChecks.length === 0) return;

  const guardResults = await runGuardrails("normalize", {
    stage: "normalize",
    eventId,
    metadata: { outlierChecks },
  });

  if (worstResult(guardResults) !== "flag") return;

  const flagged = guardResults.flatMap(r => (r.details?.flagged as PriceCheck[] | undefined) ?? []);
  for (const f of flagged) {
    const line = quotedLines.find(l => rfxLineById.get(l.rfxLineId)?.lineNo === f.lineNo);
    const rupeeImpact = Math.abs(f.price - f.peerMedian);
    const uncertainty = Math.min(1, Math.abs(f.ratio - 1) / 2);
    await db.exception.create({
      data: {
        eventId,
        quoteLineId: line?.quoteLineId ?? null,
        rfxLineId: line?.rfxLineId ?? null,
        type: "OUTLIER",
        reason: `${quote.vendor.name}'s price on line ${f.lineNo} is ${f.ratio.toFixed(2)}x the peer median (₹${f.peerMedian.toFixed(2)}) — verify before relying on it.`,
        rupeeImpact,
        uncertainty,
        priority: rupeeImpact * uncertainty,
        status: "OPEN",
      },
    });
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function emptyBreakdown(currency: string): LineBreakdown {
  return {
    rawUnitPrice: null,
    rawCurrency: currency,
    fxRate: null,
    fxRateDate: null,
    priceInrPreDiscount: null,
    discountsApplied: [],
    priceInrPostDiscount: null,
    freightAllocated: 0,
    insuranceAllocated: 0,
    incotermCode: "",
    cifEquivalentInr: null,
    basicCustomsDuty: 0,
    antiDumpingDuty: 0,
    socialWelfareSurcharge: 0,
    clearingAndHandling: 0,
    igst: 0,
    gst: 0,
    comparisonBasisInr: null,
    vendorStatedUnitTotal: null,
    computedVsStatedDelta: null,
    assumptions: [],
    unresolvableReasons: [],
  };
}
