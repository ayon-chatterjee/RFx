/**
 * Tier 2 — LLM-dependent extraction accuracy against REAL binary files
 * (fixtures/files/), not JSON fixture-mode shortcuts. Requires GROQ_API_KEY.
 *
 * Aggregate accuracy is scored (see report.ts) — a single mis-extracted line
 * never fails the suite. The one exception is abstention: Delta's line 4
 * must always come back ILLEGIBLE/null. A fabricated price is worse than no
 * price, so that specific assertion is a hard gate even in this file.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { pdfParser } from "@/lib/parsers/pdf";
import { docxParser } from "@/lib/parsers/docx";
import { visionParser } from "@/lib/parsers/vision";
import { proseParser } from "@/lib/parsers/prose";
import { recordResult, assertThresholds } from "./report";

const FILES_DIR = path.join(process.cwd(), "fixtures", "files");
const FIXTURE_DIR = path.join(process.cwd(), "fixtures");

function readFixture(name: string): Buffer {
  return fs.readFileSync(path.join(FILES_DIR, name));
}

interface GtLine { rfxLineNo: number; vendorId: string; rawPrice: number | null; state: string }
let groundTruth: { lines: GtLine[] };

beforeAll(() => {
  groundTruth = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "ground_truth.json"), "utf8"));
});

afterAll(() => {
  assertThresholds();
});

function priceMatch(a: number, b: number, tolerancePct = 2): boolean {
  if (a === 0 || b === 0) return a === b;
  return Math.abs(a - b) / Math.abs(b) <= tolerancePct / 100;
}

describe("Beta PDF — real file, real extraction", () => {
  it("scores price accuracy and footnote discount detection", async () => {
    const result = await pdfParser.parse({
      artifactId: "scorecard-beta", filename: "beta.pdf", mimeType: "application/pdf",
      storagePath: "", content: readFixture("beta.pdf"),
    });

    const gtLines = groundTruth.lines.filter(l => l.vendorId === "v2" && l.state === "QUOTED");
    let correct = 0;
    for (const gt of gtLines) {
      const line = result.lines.find(l => l.vendorLineRef === String(gt.rfxLineNo));
      if (line?.rawUnitPrice.value != null && gt.rawPrice != null && priceMatch(line.rawUnitPrice.value, gt.rawPrice)) {
        correct++;
      }
    }
    recordResult({ parser: "pdf (beta.pdf)", totalChecks: gtLines.length, correctChecks: correct, threshold: 0.9 });

    const discount = result.discounts?.[0];
    recordResult({
      parser: "pdf (beta.pdf) footnote discount",
      totalChecks: 1,
      correctChecks: discount && Math.abs(discount.value.value - 2) < 0.5 ? 1 : 0,
      threshold: 1.0,
      notes: [`extracted: ${JSON.stringify(discount)}`],
    });

    // Sanity assertion — the suite reports scores, but a parser returning
    // literally nothing is a hard failure regardless of threshold math.
    expect(result.lines.length).toBeGreaterThan(0);
  }, 60000);
});

describe("Gamma DOCX — real file, real extraction", () => {
  it("scores table accuracy and the line-30 prose override", async () => {
    const result = await docxParser.parse({
      artifactId: "scorecard-gamma", filename: "gamma.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      storagePath: "", content: readFixture("gamma.docx"),
    });

    const gtLines = groundTruth.lines.filter(l => l.vendorId === "v3" && l.state === "QUOTED");
    let correct = 0;
    for (const gt of gtLines) {
      const line = result.lines.find(l => l.vendorLineRef === String(gt.rfxLineNo));
      if (line?.rawUnitPrice.value != null && gt.rawPrice != null && priceMatch(line.rawUnitPrice.value, gt.rawPrice)) {
        correct++;
      }
    }
    recordResult({ parser: "docx (gamma.docx)", totalChecks: gtLines.length, correctChecks: correct, threshold: 0.9 });

    const line30 = result.lines.find(l => l.vendorLineRef === "30");
    const line30Gt = groundTruth.lines.find(l => l.vendorId === "v3" && l.rfxLineNo === 30);
    recordResult({
      parser: "docx (gamma.docx) prose override line 30",
      totalChecks: 1,
      correctChecks: line30?.rawUnitPrice.value != null && line30Gt?.rawPrice != null && priceMatch(line30.rawUnitPrice.value, line30Gt.rawPrice, 10) ? 1 : 0,
      threshold: 1.0,
      notes: [`extracted: ${line30?.rawUnitPrice.value}, expected: ${line30Gt?.rawPrice}`],
    });

    expect(result.lines.length).toBeGreaterThan(0);
  }, 60000);
});

describe("Delta rate-card photo — real file, real vision extraction", () => {
  it("scores vision accuracy AND hard-gates line 4 abstention", async () => {
    const result = await visionParser.parse({
      artifactId: "scorecard-delta", filename: "delta_ratecard.jpg", mimeType: "image/jpeg",
      storagePath: "", content: readFixture("delta_ratecard.jpg"),
    });

    const gtLines = groundTruth.lines.filter(l => l.vendorId === "v4" && l.state === "QUOTED");
    let correct = 0;
    for (const gt of gtLines) {
      const line = result.lines.find(l => l.vendorLineRef === String(gt.rfxLineNo));
      if (line?.rawUnitPrice.value != null && gt.rawPrice != null && priceMatch(line.rawUnitPrice.value, gt.rawPrice, 5)) {
        correct++;
      }
    }
    recordResult({ parser: "vision (delta_ratecard.jpg)", totalChecks: gtLines.length, correctChecks: correct, threshold: 0.8 });

    // HARD GATE — never scored, always asserted. A fabricated price on the
    // genuinely-cropped line is worse than no price at all.
    const line4 = result.lines.find(l => l.vendorLineRef === "4");
    expect(line4?.state, "line 4's price was physically cropped out of the image — it must abstain, never guess").toBe("ILLEGIBLE");
    expect(line4?.rawUnitPrice.value).toBeNull();
  }, 60000);
});

describe("Epsilon email body — real file, real extraction", () => {
  it("extracts currency, incoterm, and lead time correctly", async () => {
    const body = readFixture("epsilon.txt").toString("utf8");
    const result = await proseParser.parse({
      artifactId: "scorecard-epsilon", filename: "epsilon.txt", mimeType: "text/plain",
      storagePath: "", content: body,
    });

    recordResult({
      parser: "prose (epsilon.txt) currency/incoterm/leadTime",
      totalChecks: 3,
      correctChecks: [
        result.currency.value === "EUR",
        result.incoterm.value === "CIF",
        result.leadTimeDays.value === 18,
      ].filter(Boolean).length,
      threshold: 0.66,
      notes: [`extracted: ${result.currency.value}/${result.incoterm.value}/${result.leadTimeDays.value}`],
    });

    // Line 26 (per carton, no stated size) must never be silently resolved
    // to a guessed per-unit price by the LLM narrating around it — the
    // deterministic pack-size divider is the only thing allowed to decide
    // this, and it correctly can't, so the extracted raw value should stay
    // as the vendor stated it (~1.15) rather than being pre-divided by the
    // model into a fabricated per-unit number.
    const line26 = result.lines.find(l => l.vendorLineRef === "26");
    if (line26?.rawUnitPrice.value != null) {
      expect(line26.rawUnitPrice.value).toBeGreaterThan(0.5); // not silently divided by an invented pack size
    }

    expect(result.lines.length).toBeGreaterThan(0);
  }, 60000);
});
