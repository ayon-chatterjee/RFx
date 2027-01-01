import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStorage } from "@/lib/storage";
import { getParser } from "@/lib/parsers/index";
import { ExtractorError } from "@/lib/errors";

interface Manifest {
  manifest: Array<{ filename: string; mimeType: string; storageKey: string }>;
  groundTruthKey: string | null;
}

interface GroundTruthLine {
  lineRef: string;
  expectedPrice?: number | null;
  expectedState?: string;
}
interface UserGroundTruth {
  files?: Record<string, { lines: GroundTruthLine[] }>;
}

export async function POST(req: NextRequest) {
  const { jobId } = await req.json() as { jobId: string };

  const job = await db.evalJob.findUnique({ where: { id: jobId } });
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  await db.evalJob.update({ where: { id: jobId }, data: { status: "RUNNING" } });

  try {
    const { manifest, groundTruthKey } = JSON.parse(job.scorecard ?? "{}") as Manifest;
    const storage = getStorage();

    let groundTruth: UserGroundTruth = {};
    if (groundTruthKey) {
      try {
        const buf = await storage.read(groundTruthKey);
        groundTruth = JSON.parse(buf.toString("utf8"));
      } catch {
        // Malformed ground truth — proceed without scoring rather than failing the whole run.
      }
    }

    const fileResults = [];
    for (const entry of manifest) {
      const buf = await storage.read(entry.storageKey);
      const fileGt = groundTruth.files?.[entry.filename];

      try {
        const parser = getParser({
          artifactId: `eval-${jobId}-${entry.filename}`,
          filename: entry.filename,
          mimeType: entry.mimeType,
          storagePath: entry.storageKey,
          content: buf,
        });
        const extracted = await parser.parse({
          artifactId: `eval-${jobId}-${entry.filename}`,
          filename: entry.filename,
          mimeType: entry.mimeType,
          storagePath: entry.storageKey,
          content: buf,
        });

        let correct = 0;
        const lineComparisons = fileGt
          ? fileGt.lines.map(gt => {
              const line = extracted.lines.find(l => l.vendorLineRef === gt.lineRef);
              const priceMatches =
                gt.expectedPrice == null
                  ? line?.rawUnitPrice.value == null
                  : line?.rawUnitPrice.value != null &&
                    Math.abs(line.rawUnitPrice.value - gt.expectedPrice) / Math.max(Math.abs(gt.expectedPrice), 1) < 0.02;
              const stateMatches = !gt.expectedState || line?.state === gt.expectedState;
              const ok = priceMatches && stateMatches;
              if (ok) correct++;
              return {
                lineRef: gt.lineRef,
                expected: { price: gt.expectedPrice, state: gt.expectedState },
                extracted: { price: line?.rawUnitPrice.value ?? null, state: line?.state ?? "NOT_FOUND" },
                match: ok,
              };
            })
          : null;

        fileResults.push({
          filename: entry.filename,
          status: "ok",
          parserId: parser.id,
          linesExtracted: extracted.lines.length,
          accuracy: lineComparisons ? correct / Math.max(lineComparisons.length, 1) : null,
          lineComparisons,
          extractedLines: extracted.lines.map(l => ({
            lineRef: l.vendorLineRef,
            description: l.rawDescription.value,
            price: l.rawUnitPrice.value,
            uom: l.rawUom.value,
            currency: l.rawCurrency.value,
            state: l.state,
            confidence: l.rawUnitPrice.confidence,
          })),
        });
      } catch (err) {
        const isExtractorError = err instanceof ExtractorError;
        fileResults.push({
          filename: entry.filename,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
          errorType: isExtractorError ? "ExtractorError" : "Unknown",
        });
      }
    }

    await db.evalJob.update({
      where: { id: jobId },
      data: {
        status: "COMPLETE",
        scorecard: JSON.stringify({ files: fileResults }),
        completedAt: new Date(),
      },
    });

    return NextResponse.json({ ok: true, jobId });
  } catch (err) {
    await db.evalJob.update({
      where: { id: jobId },
      data: { status: "FAILED", error: err instanceof Error ? err.message : String(err) },
    });
    return NextResponse.json({ error: "Eval run failed" }, { status: 500 });
  }
}
