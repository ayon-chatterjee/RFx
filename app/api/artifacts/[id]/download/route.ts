import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStorage } from "@/lib/storage";
import * as XLSX from "xlsx";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const artifact = await db.artifact.findUnique({
    where: { id },
    include: {
      message: {
        include: {
          vendor: true,
          event: true,
        },
      },
    },
  });

  if (!artifact) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Real bytes, written by the ingestion orchestrator, take priority.
  const storage = getStorage();
  if (await storage.exists(artifact.storagePath)) {
    const buf = await storage.read(artifact.storagePath);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": artifact.mimeType,
        "Content-Disposition": `attachment; filename="${artifact.filename}"`,
      },
    });
  }

  const vendor = artifact.message.vendor;
  const eventId = artifact.message.eventId;

  // Legacy/seeded demo artifacts with no real file on disk — generate a
  // representative XLSX/text stand-in from the DB data we do have.
  // For xlsx/spreadsheet artifacts — generate a real XLSX with quote data
  const isSheet = artifact.mimeType.includes("sheet") || artifact.mimeType.includes("excel");
  const isPdf   = artifact.mimeType.includes("pdf");

  if (isSheet && vendor && eventId) {
    const quote = await db.quote.findFirst({
      where: { vendorId: vendor.id, eventId, isCurrent: true },
      include: {
        lines: {
          include: { rfxLine: true },
          orderBy: { rfxLine: { lineNo: "asc" } },
        },
        vendor: true,
      },
    });

    if (quote) {
      const rows = [
        ["#", "Description", "Qty", "UoM", `Unit Price (${quote.currency})`, "State", "Normalised Landed INR"],
        ...quote.lines.map(ql => [
          ql.rfxLine?.lineNo ?? "",
          ql.rawDescription,
          ql.rfxLine?.quantity ?? "",
          ql.rawUom ?? ql.rfxLine?.uom ?? "",
          ql.rawUnitPrice ?? (ql.state === "QUOTED" ? "" : ql.state),
          ql.state,
          ql.normalizedLandedCost != null ? Number(ql.normalizedLandedCost.toFixed(2)) : "",
        ]),
      ];

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws["!cols"] = [{ wch: 4 }, { wch: 44 }, { wch: 10 }, { wch: 8 }, { wch: 18 }, { wch: 14 }, { wch: 22 }];
      XLSX.utils.book_append_sheet(wb, ws, "Quote");

      // Meta sheet
      const meta = [
        ["Vendor", quote.vendor.name],
        ["Currency", quote.currency],
        ["Incoterm", quote.incoterm],
        ["FX Rate", quote.fxRate ? `1 ${quote.currency} = ₹${quote.fxRate}` : "N/A"],
        ["Lead Time (days)", quote.leadTimeDays ?? ""],
        ["Validity (days)", quote.validityDays ?? ""],
        ["Submitted", quote.submittedAt.toISOString().slice(0, 10)],
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meta), "Meta");

      const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
      return new NextResponse(buf, {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${artifact.filename}"`,
        },
      });
    }
  }

  if (isPdf && vendor) {
    // Serve the email body as a text file (demo — no real PDF storage)
    const content = [
      `${artifact.filename}`,
      "=".repeat(60),
      `Source: ${artifact.message.from}`,
      `Date: ${artifact.message.receivedAt.toISOString()}`,
      "",
      artifact.message.body,
    ].join("\n");

    return new NextResponse(content, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${artifact.filename.replace(".pdf", ".txt")}"`,
      },
    });
  }

  // Fallback: plain text
  return new NextResponse(`Mock content for ${artifact.filename}\n\nThis is a demo system — file storage is not configured.`, {
    headers: {
      "Content-Type": "text/plain",
      "Content-Disposition": `attachment; filename="${artifact.filename}"`,
    },
  });
}
