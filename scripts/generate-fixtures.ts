#!/usr/bin/env tsx
/**
 * Generates REAL binary vendor-quote files (not JSON pretending to be files)
 * plus a matrix of negative/edge-case files, and wires them into
 * fixtures/inbox.json via a `binaryPath` field on each attachment.
 *
 * Run AFTER scripts/generate-dataset.ts — this script reads
 * fixtures/inbox.json and fixtures/ground_truth.json as its source of truth,
 * so regenerating the dataset and re-running this script keeps the binaries
 * and ground truth in sync automatically.
 *
 * Run: npx tsx scripts/generate-fixtures.ts
 */
import fs from "fs";
import path from "path";
import XLSX from "xlsx";
import PDFDocument from "pdfkit";
import { Document, Packer, Paragraph, Table, TableRow, TableCell, WidthType } from "docx";
import { createCanvas } from "canvas";
import sharp from "sharp";

const ROOT = process.cwd();
const FIXTURE_DIR = path.join(ROOT, "fixtures");
const FILES_DIR = path.join(FIXTURE_DIR, "files");

interface InboxMessage {
  id: string;
  body: string;
  attachments: Array<{ filename: string; mimeType: string; content: string; binaryPath?: string }>;
  bodyBinaryPath?: string;
}
interface RfxLine { lineNo: number; description: string; uom: string; qty: number; hsCode: string }
interface Inbox { messages: InboxMessage[]; vendors: unknown[]; rfxLines: RfxLine[] }
interface GtLine { rfxLineNo: number; vendorId: string; rawPrice: number | null; rawCurrency: string; state: string }
interface GroundTruth { lines: GtLine[] }

function rel(root: string, p: string): string {
  return path.relative(root, p);
}

// ── Alpha (xlsx) ──────────────────────────────────────────────────────────

interface ExcelFixtureRow {
  "Line No": number;
  "Description": string;
  "UoM": string;
  "Qty": number;
  "Unit Price (₹)": number | "";
  "Total (₹)": number | "";
  "HS Code": string;
}
interface ExcelFixture {
  type: "EXCEL_FIXTURE";
  sheets: [{ name: string; hiddenRows: number[]; data: ExcelFixtureRow[] }];
}

function buildAlphaXlsx(fixture: ExcelFixture, outPath: string): void {
  const sheet = fixture.sheets[0];
  const headers = ["Line No", "Description", "UoM", "Qty", "Unit Price (₹)", "Total (₹)", "HS Code"] as const;
  const aoa: (string | number)[][] = [
    [...headers],
    ...sheet.data.map(row => headers.map(h => row[h] ?? "")),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Total row (a real =SUM() formula, not a precomputed literal)
  const dataStartRow = 1; // 0-indexed sheet row where data begins (row 0 is header)
  const totalRow = dataStartRow + sheet.data.length;
  const priceColLetter = "E"; // Unit Price (₹) is the 5th column (A..E)
  const sumFormula = `SUM(${priceColLetter}${dataStartRow + 1}:${priceColLetter}${totalRow})`;
  XLSX.utils.sheet_add_aoa(ws, [["", "Total", "", ""]], { origin: `A${totalRow + 1}` });
  ws[`E${totalRow + 1}`] = { t: "n", f: sumFormula };

  // Hidden row: fixture.hiddenRows holds 0-indexed positions within `data`
  ws["!rows"] = ws["!rows"] ?? [];
  for (const idx of sheet.hiddenRows) {
    ws["!rows"][dataStartRow + idx] = { hidden: true };
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  XLSX.writeFile(wb, outPath);
}

// ── Beta (pdf) ────────────────────────────────────────────────────────────

interface PdfFixtureRow { page: number; "Line No": number; "Description": string; "Unit Price (INR)": number; "UoM": string }
interface PdfFixture {
  type: "PDF_FIXTURE";
  textContent: PdfFixtureRow[];
  footnotes: Array<{ page: number; text: string }>;
}

async function buildBetaPdf(fixture: PdfFixture, outPath: string): Promise<void> {
  const doc = new PDFDocument({ margin: 50, autoFirstPage: false });
  const stream = fs.createWriteStream(outPath);
  doc.pipe(stream);

  doc.addPage();
  doc.fontSize(16).text("Beta Supplies India", { align: "center" });
  doc.fontSize(10).text("Quotation — Packaging Materials RFQ", { align: "center" });
  doc.moveDown(2);

  let currentPage = 1;
  doc.fontSize(10);
  for (const row of fixture.textContent) {
    while (currentPage < row.page) {
      doc.addPage();
      currentPage++;
    }
    doc.text(`Line ${row["Line No"]}: ${row["Description"]} — INR ${row["Unit Price (INR)"]} per ${row["UoM"]}`);
  }

  const maxFootnotePage = Math.max(...fixture.footnotes.map(f => f.page), currentPage);
  while (currentPage < maxFootnotePage) {
    doc.addPage();
    currentPage++;
  }
  for (const fn of fixture.footnotes) {
    doc.fontSize(8).text(fn.text, 50, 720, { width: 500 });
  }

  doc.end();
  await new Promise<void>((resolve, reject) => {
    stream.on("finish", () => resolve());
    stream.on("error", reject);
  });
}

// ── Gamma (docx) ──────────────────────────────────────────────────────────

interface DocxFixtureRow { "Line": number; "Item": string; "Rate (₹)": number; "Unit": string }
interface DocxFixture {
  type: "DOCX_FIXTURE";
  preamble: string;
  tableRows: DocxFixtureRow[];
  noQuote: number[];
  proseOverrides: Array<{ lineNo: number; text: string }>;
}

async function buildGammaDocx(fixture: DocxFixture, outPath: string): Promise<void> {
  const cell = (text: string) =>
    new TableCell({ children: [new Paragraph({ text })], width: { size: 25, type: WidthType.PERCENTAGE } });

  const headerRow = new TableRow({ children: ["Line", "Item", "Rate (₹)", "Unit"].map(h => cell(h)) });
  const dataRows = fixture.tableRows.map(r =>
    new TableRow({ children: [cell(String(r.Line)), cell(r.Item), cell(String(r["Rate (₹)"])), cell(r.Unit)] })
  );
  const noQuoteRows = fixture.noQuote.map(lineNo =>
    new TableRow({ children: [cell(String(lineNo)), cell("N/A — not in our product range"), cell(""), cell("")] })
  );

  const table = new Table({ rows: [headerRow, ...dataRows, ...noQuoteRows], width: { size: 100, type: WidthType.PERCENTAGE } });

  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ text: "Gamma Materials Ltd — Quotation", heading: "Heading1" }),
        new Paragraph({ text: fixture.preamble }),
        table,
        new Paragraph({ text: "" }),
        ...fixture.proseOverrides.map(po => new Paragraph({ text: po.text })),
      ],
    }],
  });

  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(outPath, buf);
}

// ── Delta (jpg — genuinely illegible line via rotate+crop) ─────────────────

async function buildDeltaImage(groundTruth: GroundTruth, rfxLines: RfxLine[], outPath: string): Promise<void> {
  const v4Lines = groundTruth.lines
    .filter(l => l.vendorId === "v4" && (l.state === "QUOTED" || l.state === "ILLEGIBLE"))
    .sort((a, b) => a.rfxLineNo - b.rfxLineNo);

  const width = 900;
  const height = 120 + v4Lines.length * 42;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#111111";
  ctx.font = "bold 26px sans-serif";
  ctx.fillText("Delta Export Co.", 40, 45);
  ctx.font = "16px sans-serif";
  ctx.fillText("Rate Card — FOB Shanghai — Prices in USD", 40, 75);

  ctx.font = "15px monospace";
  let y = 115;
  for (const line of v4Lines) {
    const rfxLine = rfxLines.find(r => r.lineNo === line.rfxLineNo);
    const desc = rfxLine?.description ?? `Line ${line.rfxLineNo}`;
    const priceX = line.state === "ILLEGIBLE" ? width - 25 : 720; // illegible line's price pushed to the far edge
    ctx.fillText(`Line ${line.rfxLineNo}`, 40, y);
    ctx.fillText(desc.slice(0, 42), 130, y);
    if (line.rawPrice !== null) {
      // Line 2's price is annotated with a stray ¥ instead of $ — a genuine,
      // single-row currency inconsistency on an otherwise USD-denominated
      // card, not a fabricated defect on the doc's dominant currency.
      const symbol = line.rfxLineNo === 2 ? "¥" : "USD";
      ctx.fillText(`${symbol} ${line.rawPrice.toFixed(2)} / ${rfxLine?.uom ?? ""}`, priceX, y);
    }
    y += 42;
  }

  const png = canvas.toBuffer("image/png");

  // Rotate (angled phone photo) then crop from the left — the rotation expands
  // canvas bounds, so cropping back to (near-)original width from the left edge
  // discards a real slice of the right side, physically removing the illegible
  // line's price text rather than just painting over it.
  const ANGLE = 4;
  const rotated = await sharp(png)
    .rotate(ANGLE, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
    .toBuffer();
  const rotatedMeta = await sharp(rotated).metadata();
  const cropWidth = Math.min(rotatedMeta.width ?? width, width - 70);
  const cropHeight = Math.min(rotatedMeta.height ?? height, height);

  await sharp(rotated)
    .extract({ left: 0, top: 0, width: cropWidth, height: cropHeight })
    .jpeg({ quality: 75 })
    .toFile(outPath);
}

function writeNeg(dir: string, name: string, content: Buffer | string): void {
  fs.writeFileSync(path.join(dir, name), content);
  console.log(`✓ ${name}`);
}

async function main(): Promise<void> {
  fs.mkdirSync(FILES_DIR, { recursive: true });

  const inboxPath = path.join(FIXTURE_DIR, "inbox.json");
  const gtPath = path.join(FIXTURE_DIR, "ground_truth.json");
  if (!fs.existsSync(inboxPath) || !fs.existsSync(gtPath)) {
    console.error("fixtures/inbox.json or ground_truth.json missing. Run `npm run generate-dataset` first.");
    process.exit(1);
  }

  const inbox: Inbox = JSON.parse(fs.readFileSync(inboxPath, "utf8"));
  const groundTruth: GroundTruth = JSON.parse(fs.readFileSync(gtPath, "utf8"));

  function msg(id: string): InboxMessage {
    const m = inbox.messages.find(m => m.id === id);
    if (!m) throw new Error(`Fixture message not found: ${id}`);
    return m;
  }

  // ── Alpha ──
  const alphaV1Fixture = JSON.parse(msg("msg_v1_01").attachments[0].content) as ExcelFixture;
  const alphaV2Fixture = JSON.parse(msg("msg_v1_02").attachments[0].content) as ExcelFixture;
  buildAlphaXlsx(alphaV1Fixture, path.join(FILES_DIR, "alpha_v1.xlsx"));
  buildAlphaXlsx(alphaV2Fixture, path.join(FILES_DIR, "alpha_v2.xlsx"));
  msg("msg_v1_01").attachments[0].binaryPath = rel(ROOT, path.join(FILES_DIR, "alpha_v1.xlsx"));
  msg("msg_v1_02").attachments[0].binaryPath = rel(ROOT, path.join(FILES_DIR, "alpha_v2.xlsx"));
  console.log("✓ alpha_v1.xlsx, alpha_v2.xlsx");

  // ── Beta ──
  const betaFixture = JSON.parse(msg("msg_v2_01").attachments[0].content) as PdfFixture;
  await buildBetaPdf(betaFixture, path.join(FILES_DIR, "beta.pdf"));
  msg("msg_v2_01").attachments[0].binaryPath = rel(ROOT, path.join(FILES_DIR, "beta.pdf"));
  console.log("✓ beta.pdf");

  // ── Gamma ──
  const gammaFixture = JSON.parse(msg("msg_v3_01").attachments[0].content) as DocxFixture;
  await buildGammaDocx(gammaFixture, path.join(FILES_DIR, "gamma.docx"));
  msg("msg_v3_01").attachments[0].binaryPath = rel(ROOT, path.join(FILES_DIR, "gamma.docx"));
  console.log("✓ gamma.docx");

  // ── Delta ──
  await buildDeltaImage(groundTruth, inbox.rfxLines, path.join(FILES_DIR, "delta_ratecard.jpg"));
  msg("msg_v4_01").attachments[0].binaryPath = rel(ROOT, path.join(FILES_DIR, "delta_ratecard.jpg"));
  console.log("✓ delta_ratecard.jpg");

  // ── Epsilon (plain UTF-8 email body, no attachment) ──
  fs.writeFileSync(path.join(FILES_DIR, "epsilon.txt"), msg("msg_v5_01").body, "utf8");
  msg("msg_v5_01").bodyBinaryPath = rel(ROOT, path.join(FILES_DIR, "epsilon.txt"));
  console.log("✓ epsilon.txt");

  fs.writeFileSync(inboxPath, JSON.stringify(inbox, null, 2));
  console.log("✓ fixtures/inbox.json updated with binaryPath fields");

  // ── Negative / edge-case fixtures ──

  writeNeg(FILES_DIR, "zero_byte.xlsx", Buffer.alloc(0));

  {
    // Valid workbook, header only, no data rows.
    const ws = XLSX.utils.aoa_to_sheet([["Line No", "Description", "UoM", "Qty", "Unit Price (₹)"]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Quotation");
    XLSX.writeFile(wb, path.join(FILES_DIR, "empty.xlsx"));
    console.log("✓ empty.xlsx");
  }

  writeNeg(FILES_DIR, "corrupt.xlsx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("this is not a real zip stream, just garbage bytes")]));

  {
    const realPdf = fs.readFileSync(path.join(FILES_DIR, "beta.pdf"));
    writeNeg(FILES_DIR, "truncated.pdf", realPdf.subarray(0, 120));
  }

  {
    // Minimal hand-built PDF with an /Encrypt trailer entry. The O/U/P values are
    // not cryptographically valid — pdf.js only needs to see /Encrypt referenced
    // from the trailer to refuse to open the document without a password, which
    // is all this fixture needs to trigger.
    const objects = [
      "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n",
      "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /O (0123456789abcdef0123456789abcdef) /U (0123456789abcdef0123456789abcdef) /P -4 >>\nendobj\n",
    ];
    let body = "%PDF-1.4\n";
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(body, "latin1"));
      body += obj;
    }
    const xrefOffset = Buffer.byteLength(body, "latin1");
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<00000000000000000000000000000000> <00000000000000000000000000000000>] >>\nstartxref\n${xrefOffset}\n%%EOF`;
    writeNeg(FILES_DIR, "password.pdf", Buffer.from(body + xref + trailer, "latin1"));
  }

  {
    const alphaBuf = fs.readFileSync(path.join(FILES_DIR, "alpha_v1.xlsx"));
    writeNeg(FILES_DIR, "wrong_ext.txt", alphaBuf);
  }

  {
    const headers = ["Line No", "Description", "UoM", "Qty", "Unit Price (₹)"];
    const aoa: (string | number)[][] = [headers];
    for (let i = 1; i <= 10000; i++) {
      aoa.push([i, `Bulk test item ${i}`, "PCS", 100, Number((10 + (i % 500) * 0.37).toFixed(2))]);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Bulk");
    XLSX.writeFile(wb, path.join(FILES_DIR, "giant.xlsx"));
    console.log("✓ giant.xlsx (10,000 rows)");
  }

  writeNeg(
    FILES_DIR,
    "rtl_unicode.txt",
    "عرض سعر\nالبند 1: صندوق كرتون مضلع، السعر 43 روبية للقطعة الواحدة\nشكرا\n"
  );

  writeNeg(
    FILES_DIR,
    "formula_inject.csv",
    'Line No,Description,Unit Price (₹)\n1,"Corrugated Box 12x10x8 in, 3-ply","=CMD(\'calc.exe\')"\n'
  );

  writeNeg(FILES_DIR, "unsupported.avi", Buffer.from("RIFF\x00\x00\x00\x00AVI LIST", "latin1"));

  writeNeg(FILES_DIR, "malformed_gt.json", JSON.stringify({ fxRates: { CNY_INR: 11.48 } }, null, 2)); // missing required "lines" key

  console.log("\nDone. Real binary fixtures written to fixtures/files/.");
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
