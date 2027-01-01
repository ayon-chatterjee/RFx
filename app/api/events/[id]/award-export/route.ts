import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import * as XLSX from "xlsx";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const [event, decision, rfxLines, vendors] = await Promise.all([
    db.rfxEvent.findUnique({ where: { id } }),
    db.awardDecision.findUnique({ where: { eventId: id } }),
    db.rfxLine.findMany({ where: { eventId: id }, orderBy: { lineNo: "asc" } }),
    db.vendor.findMany({ where: { dispatches: { some: { eventId: id } } } }),
  ]);

  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  if (!decision) return NextResponse.json({ error: "No award decision recorded yet" }, { status: 404 });

  const rfxLineById = Object.fromEntries(rfxLines.map(l => [l.id, l]));
  const vendorById = Object.fromEntries(vendors.map(v => [v.id, v]));

  const allocations = JSON.parse(decision.allocations) as Array<{
    rfxLineId: string; vendorId: string; reason: string; landed_inr: number;
  }>;

  const header = ["#", "Line item", "Awarded vendor", "Landed INR", "Reason"];
  const rows: (string | number)[][] = [header];
  for (const a of allocations.slice().sort((x, y) => (rfxLineById[x.rfxLineId]?.lineNo ?? 0) - (rfxLineById[y.rfxLineId]?.lineNo ?? 0))) {
    const line = rfxLineById[a.rfxLineId];
    rows.push([
      line?.lineNo ?? "",
      line?.description ?? "",
      vendorById[a.vendorId]?.name ?? a.vendorId,
      Number(a.landed_inr.toFixed(2)),
      a.reason,
    ]);
  }
  const totalInr = allocations.reduce((s, a) => s + a.landed_inr, 0);
  rows.push([]);
  rows.push(["", "", "TOTAL", Number(totalInr.toFixed(2)), ""]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 5 }, { wch: 40 }, { wch: 24 }, { wch: 14 }, { wch: 50 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Award Allocations");

  const meta = [
    ["Field", "Value"], // proper header row — see compare-export/route.ts for why
    ["Event", event.title],
    ["Decided at", decision.decidedAt.toISOString()],
    ["Overridden", decision.overridden ? "Yes" : "No"],
    ["Override reason", decision.overrideReason ?? ""],
    [""],
    ["Rationale"],
    ...decision.rationale.split("\n").map(l => [l]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meta), "Rationale");

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${event.title.replace(/[^a-z0-9]/gi, "_")}_award_decision.xlsx"`,
    },
  });
}
