import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import * as XLSX from "xlsx";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const [event, rfxLines, vendors, quotes] = await Promise.all([
    db.rfxEvent.findUnique({ where: { id } }),
    db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } }),
    db.vendor.findMany({ where: { dispatches: { some: { eventId: id } } }, orderBy: { name: "asc" } }),
    db.quote.findMany({
      where: { eventId: id, isCurrent: true },
      include: { lines: true, vendor: true },
    }),
  ]);

  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const quoteByVendor = Object.fromEntries(quotes.map(q => [q.vendorId, q]));

  const header = ["#", "Line item", "UoM", "Qty", "Target ≤ INR", ...vendors.map(v => `${v.name} (INR)`)];
  const rows: (string | number)[][] = [header];

  for (const line of rfxLines) {
    const row: (string | number)[] = [
      line.lineNo,
      line.description,
      line.uom,
      line.quantity,
      line.targetPrice ?? "",
    ];
    for (const vendor of vendors) {
      const quote = quoteByVendor[vendor.id];
      const ql = quote?.lines.find(l => l.rfxLineId === line.id);
      row.push(
        ql?.state === "QUOTED" && ql.normalizedLandedCost != null
          ? Number(ql.normalizedLandedCost.toFixed(2))
          : (ql?.state ?? "NOT_DISPATCHED")
      );
    }
    rows.push(row);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 5 }, { wch: 40 }, { wch: 8 }, { wch: 8 }, { wch: 12 }, ...vendors.map(() => ({ wch: 20 }))];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Comparison");

  const meta = [
    ["Field", "Value"], // proper header row — without one, sheet_to_json treats
    // the first key/value pair as column headers, which can produce false
    // matches against a real data sheet's column-detection heuristics
    ["Event", event.title],
    ["Category", event.category],
    ["Currency basis", "INR landed, net creditable taxes"],
    ["Generated", new Date().toISOString()],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meta), "Meta");

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${event.title.replace(/[^a-z0-9]/gi, "_")}_comparison.xlsx"`,
    },
  });
}
