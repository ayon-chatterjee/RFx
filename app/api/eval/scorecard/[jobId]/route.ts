import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await params;

  const job = await db.evalJob.findUnique({ where: { id: jobId } });
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  return NextResponse.json({
    id: job.id,
    status: job.status,
    fileCount: job.fileCount,
    scorecard: job.status === "COMPLETE" && job.scorecard ? JSON.parse(job.scorecard) : null,
    error: job.error,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  });
}
