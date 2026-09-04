import { NextRequest, NextResponse } from "next/server";
import { draftRfxFromDescription } from "@/lib/extract/rfxDraft";

export async function POST(req: NextRequest) {
  const { description } = await req.json() as { description: string };

  if (!description?.trim()) {
    return NextResponse.json({ error: "description required" }, { status: 400 });
  }

  try {
    const draft = await draftRfxFromDescription(description);
    return NextResponse.json(draft);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Draft generation failed" },
      { status: 502 }
    );
  }
}
