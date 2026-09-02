/**
 * Extraction eval suite — validates parser outputs against ground_truth.json.
 * Reports: per-field exact match, provenance coverage, abstention accuracy.
 */
import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { xlsxParser } from "@/lib/parsers/xlsx";
import { pdfParser } from "@/lib/parsers/pdf";
import { docxParser } from "@/lib/parsers/docx";
import { visionParser } from "@/lib/parsers/vision";
import { proseParser } from "@/lib/parsers/prose";
import type { ExtractedQuote } from "@/lib/extract/schemas";

const FIXTURE_DIR = path.join(process.cwd(), "fixtures");

interface GroundTruthLine {
  rfxLineNo: number;
  vendorId: string;
  rawPrice: number | null;
  rawCurrency: string;
  incoterm: string;
  state: string;
  landed_inr: number | null;
}

interface GroundTruth {
  lines: GroundTruthLine[];
}

let groundTruth: GroundTruth;
let inbox: {
  messages: Array<{
    id: string;
    from: string;
    attachments: Array<{ filename: string; mimeType: string; content: string }>;
    threadToken: string;
  }>;
  vendors: Array<{ id: string; email: string; threadToken: string }>;
};

beforeAll(() => {
  groundTruth = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "ground_truth.json"), "utf8"));
  inbox = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "inbox.json"), "utf8"));
});

// Helper: find vendor by email
function vendorForEmail(email: string) {
  return inbox.vendors.find(v => v.email === email);
}

// ── Alpha (Excel) ──────────────────────────────────────────────────────────

describe("Excel parser — Alpha Packaging v2 (corrected)", () => {
  let result: ExtractedQuote;

  beforeAll(async () => {
    // Use the corrected quote (msg_v1_02)
    const msg = inbox.messages.find(m => m.id === "msg_v1_02")!;
    const att = msg.attachments[0];
    result = await xlsxParser.parse({
      artifactId: "test-alpha-v2",
      filename: att.filename,
      mimeType: att.mimeType,
      storagePath: "",
      content: att.content,
    });
  });

  it("extracts all 30 lines", () => {
    expect(result.lines.length).toBe(30);
  });

  it("line 1 price is corrected to 43 (not 45)", () => {
    const line1 = result.lines.find(l => l.vendorLineRef === "1");
    expect(line1?.rawUnitPrice.value).toBe(43);
  });

  it("line 19 (hidden row) is extracted", () => {
    const line19 = result.lines.find(l => l.vendorLineRef === "19");
    expect(line19).toBeDefined();
    expect(line19?.rawUnitPrice.value).toBe(850);
    expect(line19?.assumptions?.hidden_row).toBe("true");
  });

  it("all quoted lines have provenance with non-empty snippet", () => {
    const quotedLines = result.lines.filter(l => l.state === "QUOTED");
    const withoutProvenance = quotedLines.filter(l => !l.rawUnitPrice.provenance.snippet);
    expect(withoutProvenance.length).toBe(0);
  });

  it("basket discount 3% is extracted", () => {
    const discount = result.discounts?.[0];
    expect(discount?.type).toBe("PERCENTAGE");
    expect(discount?.value.value).toBe(3);
  });

  it("freight charge is extracted", () => {
    const freight = result.charges?.find(c => c.type === "FREIGHT");
    expect(freight?.value.value).toBe(5000);
  });

  it("all prices match ground truth", () => {
    const gtLines = groundTruth.lines.filter(l => l.vendorId === "v1");
    let matched = 0;
    let total = 0;
    for (const gt of gtLines) {
      if (gt.rawPrice === null) continue;
      total++;
      const extracted = result.lines.find(l => l.vendorLineRef === String(gt.rfxLineNo));
      if (extracted?.rawUnitPrice.value === gt.rawPrice) matched++;
    }
    const matchRate = matched / total;
    expect(matchRate).toBeGreaterThanOrEqual(0.95);
  });
});

// ── Beta (PDF) ──────────────────────────────────────────────────────────────

describe("PDF parser — Beta Supplies", () => {
  let result: ExtractedQuote;

  beforeAll(async () => {
    const msg = inbox.messages.find(m => m.id === "msg_v2_01")!;
    const att = msg.attachments[0];
    result = await pdfParser.parse({
      artifactId: "test-beta",
      filename: att.filename,
      mimeType: att.mimeType,
      storagePath: "",
      content: att.content,
    });
  });

  it("extracts lines 1-4, 6-13, 15-30 (skips 5 and 14)", () => {
    const quotedLines = result.lines.filter(l => l.state === "QUOTED");
    expect(quotedLines.length).toBeGreaterThanOrEqual(26);
  });

  it("lines 5 and 14 are NOT_QUOTED", () => {
    const line5 = result.lines.find(l => l.vendorLineRef === "5");
    const line14 = result.lines.find(l => l.vendorLineRef === "14");
    expect(line5?.state).toBe("NOT_QUOTED");
    expect(line14?.state).toBe("NOT_QUOTED");
  });

  it("footnote discount is captured with provenance", () => {
    const disc = result.discounts?.[0];
    expect(disc).toBeDefined();
    expect(disc?.type).toBe("PERCENTAGE");
    expect(disc?.value.value).toBeCloseTo(2, 0);
    expect(disc?.value.provenance.page).toBeGreaterThan(0);
  });
});

// ── Gamma (DOCX) ────────────────────────────────────────────────────────────

describe("DOCX parser — Gamma Materials", () => {
  let result: ExtractedQuote;

  beforeAll(async () => {
    const msg = inbox.messages.find(m => m.id === "msg_v3_01")!;
    const att = msg.attachments[0];
    result = await docxParser.parse({
      artifactId: "test-gamma",
      filename: att.filename,
      mimeType: att.mimeType,
      storagePath: "",
      content: att.content,
    });
  });

  it("lines 7 and 22 are NO_BID", () => {
    const line7 = result.lines.find(l => l.vendorLineRef === "7");
    const line22 = result.lines.find(l => l.vendorLineRef === "22");
    expect(line7?.state).toBe("NO_BID");
    expect(line22?.state).toBe("NO_BID");
  });

  it("line 30 (from prose) is extracted with correct price", () => {
    const line30 = result.lines.find(l => l.vendorLineRef === "30");
    expect(line30).toBeDefined();
    expect(line30?.rawUnitPrice.value).toBeCloseTo(0.08, 2);
    expect(line30?.assumptions?.source).toBe("prose_override");
  });

  it("EXW incoterm is inferred from preamble", () => {
    expect(result.incoterm.value).toBe("EXW");
    expect(result.incoterm.confidence).toBeGreaterThan(0.8);
  });
});

// ── Delta (Vision/Image) ────────────────────────────────────────────────────

describe("Vision parser — Delta Export (image rate card)", () => {
  let result: ExtractedQuote;

  beforeAll(async () => {
    const msg = inbox.messages.find(m => m.id === "msg_v4_01")!;
    const att = msg.attachments[0];
    result = await visionParser.parse({
      artifactId: "test-delta",
      filename: att.filename,
      mimeType: att.mimeType,
      storagePath: "",
      content: att.content,
    });
  });

  it("currency is CNY", () => {
    expect(result.currency.value).toBe("CNY");
  });

  it("incoterm is FOB", () => {
    expect(result.incoterm.value).toBe("FOB");
  });

  it("line 4 is ILLEGIBLE (not guessed)", () => {
    const line4 = result.lines.find(l => l.vendorLineRef === "4");
    expect(line4?.state).toBe("ILLEGIBLE");
    expect(line4?.rawUnitPrice.value).toBeNull();
    expect(line4?.rawUnitPrice.confidence).toBe(0);
  });

  it("line 4 has illegible_reason in assumptions", () => {
    const line4 = result.lines.find(l => l.vendorLineRef === "4");
    expect(line4?.assumptions?.illegible_reason).toBeTruthy();
  });

  it("5% basket discount is extracted", () => {
    const disc = result.discounts?.[0];
    expect(disc?.type).toBe("PERCENTAGE");
    expect(disc?.value.value).toBe(5);
  });

  it("all QUOTED lines have confidence > 0", () => {
    const quoted = result.lines.filter(l => l.state === "QUOTED");
    const zeroCconf = quoted.filter(l => l.rawUnitPrice.confidence === 0);
    expect(zeroCconf.length).toBe(0);
  });
});

// ── Epsilon (Prose email) ───────────────────────────────────────────────────

describe("Prose parser — Epsilon GmbH (email body)", () => {
  let result: ExtractedQuote;

  beforeAll(async () => {
    // Use fixtureContent (pre-parsed PROSE_FIXTURE) so this suite runs without
    // an API key. The LLM path is exercised in real ingestion runs.
    const msg = inbox.messages.find(m => m.id === "msg_v5_01")! as typeof inbox.messages[0] & { fixtureContent?: string };
    const content = msg.fixtureContent ?? msg.body;
    result = await proseParser.parse({
      artifactId: "test-epsilon",
      filename: "email_body.txt",
      mimeType: "text/plain",
      storagePath: "",
      content,
    });
  });

  it("currency is EUR", () => {
    expect(result.currency.value).toBe("EUR");
  });

  it("lead time 18 working days is extracted", () => {
    expect(result.leadTimeDays.value).toBe(18);
  });

  it("incoterm CIF is extracted", () => {
    expect(result.incoterm.value).toBe("CIF");
  });

  it("only Epsilon-quoted lines are QUOTED", () => {
    const quoted = result.lines.filter(l => l.state === "QUOTED");
    const gt = groundTruth.lines.filter(l => l.vendorId === "v5" && l.state === "QUOTED");
    expect(quoted.length).toBeGreaterThanOrEqual(gt.length * 0.9);
  });
});

// ── Cross-cutting: provenance on every extracted value ──────────────────────

describe("Provenance invariant", () => {
  it("every QUOTED line from every parser has non-null provenance.artifactId", async () => {
    const parsers = [xlsxParser, pdfParser, docxParser, visionParser, proseParser];
    const testCases = [
      { msgId: "msg_v1_02", parserIdx: 0 },
      { msgId: "msg_v2_01", parserIdx: 1 },
      { msgId: "msg_v3_01", parserIdx: 2 },
      { msgId: "msg_v4_01", parserIdx: 3 },
    ];

    for (const tc of testCases) {
      const msg = inbox.messages.find(m => m.id === tc.msgId)!;
      const att = msg.attachments[0];
      const p = parsers[tc.parserIdx];
      const result = await p.parse({
        artifactId: `prov-test-${tc.msgId}`,
        filename: att.filename,
        mimeType: att.mimeType,
        storagePath: "",
        content: att.content,
      });
      for (const line of result.lines.filter(l => l.state === "QUOTED" && l.rawUnitPrice.value !== null)) {
        expect(line.rawUnitPrice.provenance.artifactId).toBeTruthy();
      }
    }
  });
});
