import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStorage } from "@/lib/storage";

const MAX_FILES = 20;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  const groundTruthFile = form.get("groundTruth");

  if (files.length === 0) {
    return NextResponse.json({ error: "At least one file is required" }, { status: 400 });
  }
  if (files.length > MAX_FILES) {
    return NextResponse.json({ error: `Too many files (max ${MAX_FILES})` }, { status: 400 });
  }
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: `${f.name} exceeds the ${MAX_FILE_BYTES / (1024 * 1024)}MB limit` }, { status: 400 });
    }
  }

  const job = await db.evalJob.create({
    data: { status: "PENDING", fileCount: files.length },
  });

  const storage = getStorage();
  const manifest: Array<{ filename: string; mimeType: string; storageKey: string }> = [];

  for (const file of files) {
    const buf = Buffer.from(await file.arrayBuffer());
    const storageKey = `eval/${job.id}/${file.name}`;
    await storage.write(storageKey, buf);
    manifest.push({ filename: file.name, mimeType: file.type || "application/octet-stream", storageKey });
  }

  let groundTruthKey: string | null = null;
  if (groundTruthFile instanceof File) {
    const buf = Buffer.from(await groundTruthFile.arrayBuffer());
    groundTruthKey = `eval/${job.id}/_ground_truth.json`;
    await storage.write(groundTruthKey, buf);
  }

  // Manifest travels in the job's scorecard field until run() replaces it
  // with real results — keeps this route free of any extra table.
  await db.evalJob.update({
    where: { id: job.id },
    data: { scorecard: JSON.stringify({ manifest, groundTruthKey }) },
  });

  return NextResponse.json({ jobId: job.id, fileCount: files.length });
}
