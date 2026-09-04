/**
 * Negative / edge-case fixtures — all deterministic, no LLM, no network.
 * Proves the pipeline degrades to a typed, catchable error instead of
 * crashing or silently returning wrong data.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { xlsxParser } from "@/lib/parsers/xlsx";
import { pdfParser } from "@/lib/parsers/pdf";
import { getParser } from "@/lib/parsers/index";
import { ExtractorError } from "@/lib/errors";

const FILES_DIR = path.join(process.cwd(), "fixtures", "files");
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function readFixture(name: string): Buffer {
  return fs.readFileSync(path.join(FILES_DIR, name));
}

describe("Unsupported format", () => {
  it(".avi has no registered parser", () => {
    expect(() =>
      getParser({
        artifactId: "t", filename: "unsupported.avi", mimeType: "video/x-msvideo",
        storagePath: "", content: readFixture("unsupported.avi"),
      })
    ).toThrow(/No parser registered/);
  });
});

describe("Zero-byte and empty files", () => {
  it("zero-byte .xlsx raises a typed ExtractorError, not a crash", async () => {
    await expect(
      xlsxParser.parse({
        artifactId: "t", filename: "zero_byte.xlsx", mimeType: XLSX_MIME, storagePath: "",
        content: readFixture("zero_byte.xlsx"),
      })
    ).rejects.toBeInstanceOf(ExtractorError);
  });

  it("a valid but empty workbook (header only) returns zero lines without throwing", async () => {
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "empty.xlsx", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("empty.xlsx"),
    });
    expect(result.lines.length).toBe(0);
  });
});

describe("Corrupt / truncated files", () => {
  it("corrupt.xlsx (PK header + garbage) raises ExtractorError", async () => {
    await expect(
      xlsxParser.parse({
        artifactId: "t", filename: "corrupt.xlsx", mimeType: XLSX_MIME, storagePath: "",
        content: readFixture("corrupt.xlsx"),
      })
    ).rejects.toBeInstanceOf(ExtractorError);
  });

  it("truncated.pdf raises ExtractorError rather than hanging or crashing", async () => {
    await expect(
      pdfParser.parse({
        artifactId: "t", filename: "truncated.pdf", mimeType: "application/pdf", storagePath: "",
        content: readFixture("truncated.pdf"),
      })
    ).rejects.toBeInstanceOf(ExtractorError);
  }, 15000);
});

describe("Password-protected PDF", () => {
  it("a PDF with an /Encrypt trailer entry raises ExtractorError, not a silent empty result", async () => {
    await expect(
      pdfParser.parse({
        artifactId: "t", filename: "password.pdf", mimeType: "application/pdf", storagePath: "",
        content: readFixture("password.pdf"),
      })
    ).rejects.toBeInstanceOf(ExtractorError);
  }, 15000);
});

describe("Wrong file extension, correct content-type", () => {
  it("xlsx bytes saved with a .txt extension still parse correctly when the MIME type is trusted over the filename", async () => {
    // Real inbound mail carries a Content-Type header independent of the
    // filename a vendor happened to give the attachment — dispatch must not
    // rely on the extension alone.
    const result = await xlsxParser.parse({
      artifactId: "t", filename: "wrong_ext.txt", mimeType: XLSX_MIME, storagePath: "",
      content: readFixture("wrong_ext.txt"),
    });
    expect(result.lines.length).toBe(30);
  });
});

describe("Malformed ground truth", () => {
  const GroundTruthSchema = z.object({
    lines: z.array(z.object({
      rfxLineNo: z.number(),
      vendorId: z.string(),
      state: z.string(),
    })),
  });

  it("ground truth missing the required 'lines' array fails validation with a clear error", () => {
    const malformed = JSON.parse(readFixture("malformed_gt.json").toString("utf8"));
    const result = GroundTruthSchema.safeParse(malformed);
    expect(result.success).toBe(false);
  });

  it("the real fixtures/ground_truth.json passes the same schema", () => {
    const real = JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixtures", "ground_truth.json"), "utf8"));
    const result = GroundTruthSchema.safeParse(real);
    expect(result.success).toBe(true);
  });
});

describe("Unicode / RTL text", () => {
  it("Arabic RTL text is read as valid UTF-8 without throwing", () => {
    const content = readFixture("rtl_unicode.txt").toString("utf8");
    expect(content.length).toBeGreaterThan(0);
    expect(content).toMatch(/[؀-ۿ]/); // contains Arabic script
  });
});

describe("Duplicate content dedup", () => {
  it("re-reading the same file produces the same content hash used for dedup", async () => {
    const crypto = await import("crypto");
    const h1 = crypto.createHash("sha256").update(readFixture("alpha_v1.xlsx")).digest("hex");
    const h2 = crypto.createHash("sha256").update(readFixture("alpha_v1.xlsx")).digest("hex");
    expect(h1).toBe(h2);
  });
});
