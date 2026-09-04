"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { UploadCloud, Loader2, FileText, X, Download } from "lucide-react";
import ScorecardView, { type ScorecardData } from "./ScorecardView";

type JobStatus = "IDLE" | "UPLOADING" | "PENDING" | "RUNNING" | "COMPLETE" | "FAILED";

const GT_TEMPLATE = {
  files: {
    "your_quote_file.xlsx": {
      lines: [
        { lineRef: "1", expectedPrice: 43.0, expectedState: "QUOTED" },
        { lineRef: "2", expectedPrice: null, expectedState: "NOT_QUOTED" },
      ],
    },
  },
};

export default function EvalUploadForm() {
  const [files, setFiles] = useState<File[]>([]);
  const [groundTruth, setGroundTruth] = useState<File | null>(null);
  const [status, setStatus] = useState<JobStatus>("IDLE");
  const [jobId, setJobId] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<ScorecardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  function addFiles(fileList: FileList | null) {
    if (!fileList) return;
    setFiles(prev => [...prev, ...Array.from(fileList)]);
  }
  function removeFile(i: number) {
    setFiles(prev => prev.filter((_, idx) => idx !== i));
  }

  const poll = useCallback((id: string) => {
    pollRef.current = setInterval(async () => {
      const res = await fetch(`/api/eval/scorecard/${id}`);
      const data = await res.json() as { status: JobStatus; scorecard: ScorecardData | null; error?: string };
      setStatus(data.status);
      if (data.status === "COMPLETE") {
        setScorecard(data.scorecard);
        if (pollRef.current) clearInterval(pollRef.current);
      } else if (data.status === "FAILED") {
        setError(data.error ?? "Eval run failed");
        if (pollRef.current) clearInterval(pollRef.current);
      }
    }, 1200);
  }, []);

  async function run() {
    if (files.length === 0) return;
    setError(null);
    setScorecard(null);
    setStatus("UPLOADING");

    const form = new FormData();
    for (const f of files) form.append("files", f);
    if (groundTruth) form.append("groundTruth", groundTruth);

    try {
      const uploadRes = await fetch("/api/eval/upload", { method: "POST", body: form });
      const uploadData = await uploadRes.json() as { jobId?: string; error?: string };
      if (!uploadRes.ok || !uploadData.jobId) { setError(uploadData.error ?? "Upload failed"); setStatus("FAILED"); return; }

      setJobId(uploadData.jobId);
      setStatus("PENDING");

      const runRes = await fetch("/api/eval/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: uploadData.jobId }),
      });
      if (!runRes.ok) { setError("Eval run failed to start"); setStatus("FAILED"); return; }

      setStatus("RUNNING");
      poll(uploadData.jobId);
    } catch {
      setError("Network error — try again");
      setStatus("FAILED");
    }
  }

  function downloadTemplate() {
    const blob = new Blob([JSON.stringify(GT_TEMPLATE, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ground-truth-template.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  const busy = status === "UPLOADING" || status === "PENDING" || status === "RUNNING";

  return (
    <div className="flex flex-col gap-5">
      <div className="border-2 border-dashed rounded-lg p-6 bg-white">
        <label className="flex flex-col items-center gap-2 cursor-pointer text-center">
          <UploadCloud className="h-8 w-8 text-gray-300" />
          <span className="text-sm font-medium text-gray-700">Click to choose files, or drag them here</span>
          <span className="text-xs text-gray-400">.xlsx, .xls, .csv, .pdf, .docx, .jpg, .png — any mix</span>
          <input
            type="file"
            multiple
            className="hidden"
            onChange={e => addFiles(e.target.files)}
          />
        </label>

        {files.length > 0 && (
          <div className="mt-4 flex flex-col gap-1.5">
            {files.map((f, i) => (
              <div key={i} className="flex items-center gap-2 text-sm border rounded px-2.5 py-1.5 bg-gray-50">
                <FileText className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                <span className="flex-1 truncate">{f.name}</span>
                <span className="text-xs text-gray-400">{(f.size / 1024).toFixed(0)} KB</span>
                <button onClick={() => removeFile(i)} className="text-gray-300 hover:text-red-500">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border rounded-lg px-4 py-3 bg-white">
        <div className="flex flex-col gap-0.5">
          <label className="text-sm font-medium text-gray-700 cursor-pointer">
            Ground truth (optional)
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={e => setGroundTruth(e.target.files?.[0] ?? null)}
            />
          </label>
          <span className="text-xs text-gray-400">
            {groundTruth ? groundTruth.name : "Score extraction accuracy against expected values, keyed by filename"}
          </span>
        </div>
        <button onClick={downloadTemplate} className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
          <Download className="h-3 w-3" /> Download template
        </button>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded px-3 py-2">{error}</p>}

      <Button onClick={run} disabled={files.length === 0 || busy} className="self-start">
        {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <UploadCloud className="h-4 w-4 mr-2" />}
        {status === "UPLOADING" ? "Uploading…" : status === "RUNNING" || status === "PENDING" ? "Extracting…" : "Run extraction"}
      </Button>

      {jobId && busy && (
        <p className="text-xs text-gray-400">Job {jobId} — running the same parsers as the live product against your files.</p>
      )}

      {scorecard && <ScorecardView scorecard={scorecard} />}
    </div>
  );
}
