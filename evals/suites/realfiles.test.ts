/**
 * Real-file parsing — exercises the ACTUAL xlsx parsing code path against
 * real binary files (fixtures/files/), not the JSON fixture-mode shortcut.
 * Deterministic, no LLM, no network — hard gate.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { xlsxParser } from "@/lib/parsers/xlsx";

const FILES_DIR = path.join(process.cwd(), "fixtures", "files");
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function readFixture(name: string): Buffer {
  return fs.readFileSync(path.join(FILES_DIR, name));
}

describe("Real alpha_v2.xlsx (corrected quote)", () => {
  it("extracts all 30 lines", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    expect(result.lines.length).toBe(30);
  });

  it("line 1 price is 43 (post-correction)", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    const line1 = result.lines.find(l => l.vendorLineRef === "1");
    expect(line1?.rawUnitPrice.value).toBe(43);
  });

  it("hidden row (line 19) is extracted with assumptions.hidden_row and correct price", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    const line19 = result.lines.find(l => l.vendorLineRef === "19");
    expect(line19?.assumptions?.hidden_row).toBe("true");
    expect(line19?.rawUnitPrice.value).toBe(850);
  });

  it("total/summary row does not leak into extracted lines", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    const leaked = result.lines.some(l => l.rawDescription.value.toLowerCase().includes("total"));
    expect(leaked).toBe(false);
  });

  it("every QUOTED line has a real cellRef and non-empty snippet", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    for (const line of result.lines.filter(l => l.state === "QUOTED")) {
      expect(line.rawUnitPrice.provenance.cellRef).toMatch(/^[A-Z]+\d+$/);
      expect(line.rawUnitPrice.provenance.snippet.length).toBeGreaterThan(0);
    }
  });

  it("parserVersion is set on the real (non-fixture) path", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v2.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v2.xlsx"),
    });
    expect(result.parserVersion).toBe("xlsx-v1");
  });
});

describe("Real alpha_v1.xlsx (pre-correction quote)", () => {
  it("line 1 price is 45 (pre-correction)", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "alpha_v1.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("alpha_v1.xlsx"),
    });
    const line1 = result.lines.find(l => l.vendorLineRef === "1");
    expect(line1?.rawUnitPrice.value).toBe(45);
  });
});

describe("Formula injection safety (real CSV)", () => {
  it("a formula-looking price is read as literal text, never executed, and flagged UNRESOLVABLE", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "formula_inject.csv", mimeType: "text/csv", storagePath: "",
      content: readFixture("formula_inject.csv"),
    });
    expect(result.lines.length).toBeGreaterThan(0);
    const line = result.lines[0];
    expect(line.state).toBe("UNRESOLVABLE");
    expect(line.rawUnitPrice.value).toBeNull();
  });
});

describe("Row cap on oversized real files", () => {
  it("giant.xlsx (10,000 rows) is capped, not read unbounded into memory", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "giant.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("giant.xlsx"),
    });
    expect(result.lines.length).toBeLessThan(10000);
    const truncationMarker = result.lines.find(l => l.vendorLineRef === "__truncated__");
    expect(truncationMarker).toBeDefined();
  }, 15000);
});

describe("Content-based artifact hashing", () => {
  it("sha256 of identical file content is stable across reads", () => {
    const buf1 = readFixture("alpha_v1.xlsx");
    const buf2 = readFixture("alpha_v1.xlsx");
    const hash1 = crypto.createHash("sha256").update(buf1).digest("hex");
    const hash2 = crypto.createHash("sha256").update(buf2).digest("hex");
    expect(hash1).toBe(hash2);
  });

  it("sha256 differs for different file content (alpha_v1 vs alpha_v2)", () => {
    const hash1 = crypto.createHash("sha256").update(readFixture("alpha_v1.xlsx")).digest("hex");
    const hash2 = crypto.createHash("sha256").update(readFixture("alpha_v2.xlsx")).digest("hex");
    expect(hash1).not.toBe(hash2);
  });
});
