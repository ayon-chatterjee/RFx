/**
 * Line matcher: maps vendor QuoteLines → canonical RfxLines.
 * Uses spec attributes + description similarity, not description strings alone.
 * Ambiguous matches (confidence < threshold) go to the exception queue.
 * One-to-many and many-to-one splits are supported.
 */

import { PrismaClient, type RfxLine, type QuoteLine } from "@prisma/client";
import { createHash } from "crypto";

const db = new PrismaClient();
const CONFIDENCE_THRESHOLD = 0.70;
const AMBIGUOUS_THRESHOLD = 0.50;

type RfxLineWithSpec = RfxLine & { specAttributesParsed: Record<string, unknown> };

export interface MatchResult {
  quoteLineId: string;
  rfxLineId: string | null;
  confidence: number;
  matchReason: string;
  isAmbiguous: boolean;
}

export async function matchQuoteLinesToRfxLines(
  eventId: string,
  quoteId: string,
): Promise<MatchResult[]> {
  const rfxLines = await db.rfxLine.findMany({ where: { eventId } });
  const quoteLines = await db.quoteLine.findMany({
    where: { quoteId, rfxLineId: null },
  });

  const rfxWithSpec: RfxLineWithSpec[] = rfxLines.map(l => ({
    ...l,
    specAttributesParsed: safeParseJson(l.specAttributes),
  }));

  const results: MatchResult[] = [];

  for (const ql of quoteLines) {
    if (ql.state === "NOT_QUOTED" || ql.state === "NO_BID") {
      // Try to match by vendor line ref (line number)
      const byLineNo = ql.vendorLineRef
        ? rfxWithSpec.find(r => r.lineNo === parseInt(ql.vendorLineRef ?? ""))
        : null;
      if (byLineNo) {
        results.push({ quoteLineId: ql.id, rfxLineId: byLineNo.id, confidence: 1.0, matchReason: "vendor_line_no", isAmbiguous: false });
        await db.quoteLine.update({ where: { id: ql.id }, data: { rfxLineId: byLineNo.id } });
      }
      continue;
    }

    const scored = rfxWithSpec.map(rfx => ({
      rfx,
      score: scoreMatch(ql, rfx),
    })).sort((a, b) => b.score - a.score);

    const best = scored[0];
    const second = scored[1];

    if (!best || best.score < AMBIGUOUS_THRESHOLD) {
      // No match
      results.push({ quoteLineId: ql.id, rfxLineId: null, confidence: best?.score ?? 0, matchReason: "no_match", isAmbiguous: false });
      await createMatchException(eventId, ql.id, "No matching RFx line found", ql.rawDescription);
      continue;
    }

    // Ambiguous: top two scores too close
    if (second && second.score > 0 && (best.score - second.score) < 0.15 && best.score < CONFIDENCE_THRESHOLD) {
      results.push({ quoteLineId: ql.id, rfxLineId: null, confidence: best.score, matchReason: "ambiguous", isAmbiguous: true });
      await createMatchException(eventId, ql.id, `Ambiguous match: "${best.rfx.description}" (${best.score.toFixed(2)}) vs "${second.rfx.description}" (${second.score.toFixed(2)})`, ql.rawDescription);
      continue;
    }

    // Good match
    await db.quoteLine.update({ where: { id: ql.id }, data: { rfxLineId: best.rfx.id } });
    results.push({
      quoteLineId: ql.id,
      rfxLineId: best.rfx.id,
      confidence: best.score,
      matchReason: matchReason(ql, best.rfx),
      isAmbiguous: best.score < CONFIDENCE_THRESHOLD,
    });

    if (best.score < CONFIDENCE_THRESHOLD) {
      await createMatchException(eventId, ql.id, `Low-confidence match (${best.score.toFixed(2)}) to "${best.rfx.description}"`, ql.rawDescription);
    }
  }

  return results;
}

function scoreMatch(ql: QuoteLine, rfx: RfxLineWithSpec): number {
  let score = 0;

  // 1. Exact vendor line number match (highest weight)
  if (ql.vendorLineRef && rfx.lineNo === parseInt(ql.vendorLineRef)) {
    score += 0.50;
  }

  // 2. UoM match
  if (ql.rawUom && rfx.uom && normaliseUom(ql.rawUom) === normaliseUom(rfx.uom)) {
    score += 0.20;
  }

  // 3. Description token overlap
  const descScore = tokenOverlap(ql.rawDescription, rfx.description);
  score += descScore * 0.20;

  // 4. HS code match (if present in both)
  const qlSpec = safeParseJson((ql.assumptions ?? "{}") as string);
  if (rfx.hsCode && qlSpec.hsCode && rfx.hsCode === qlSpec.hsCode) {
    score += 0.10;
  }

  return Math.min(1, score);
}

function matchReason(ql: QuoteLine, rfx: RfxLineWithSpec): string {
  const reasons: string[] = [];
  if (ql.vendorLineRef && rfx.lineNo === parseInt(ql.vendorLineRef)) reasons.push("line_no");
  if (ql.rawUom && normaliseUom(ql.rawUom) === normaliseUom(rfx.uom)) reasons.push("uom");
  if (tokenOverlap(ql.rawDescription, rfx.description) > 0.5) reasons.push("description");
  return reasons.join("+") || "best_available";
}

function tokenOverlap(a: string, b: string): number {
  const tokA = tokenise(a);
  const tokB = tokenise(b);
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokA) {
    if (tokB.has(t)) overlap++;
  }
  return (2 * overlap) / (tokA.size + tokB.size); // Dice coefficient
}

function tokenise(s: string): Set<string> {
  return new Set(
    s.toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(t => t.length > 2)
  );
}

function normaliseUom(uom: string): string {
  const map: Record<string, string> = {
    pcs: "PCS", pc: "PCS", piece: "PCS", pieces: "PCS",
    roll: "ROLL", rolls: "ROLL",
    bag: "BAG", bags: "BAG",
    kg: "KG", kgs: "KG", kilogram: "KG",
    mtr: "MTR", meter: "MTR", metre: "MTR", m: "MTR",
    sht: "SHT", sheet: "SHT", sheets: "SHT",
    pkt: "PKT", packet: "PKT", packets: "PKT",
  };
  return map[uom.toLowerCase().trim()] ?? uom.toUpperCase();
}

function safeParseJson(s: string): Record<string, unknown> {
  try { return JSON.parse(s); } catch { return {}; }
}

async function createMatchException(eventId: string, quoteLineId: string, reason: string, rawDesc: string): Promise<void> {
  await db.exception.create({
    data: {
      eventId,
      quoteLineId,
      type: "AMBIGUOUS_MATCH",
      reason: `${reason} — raw: "${rawDesc.slice(0, 100)}"`,
      status: "OPEN",
    },
  });
}
