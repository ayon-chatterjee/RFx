"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, X, Loader2 } from "lucide-react";

interface Props { exceptionId: string }

export default function ExceptionActions({ exceptionId }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState<"ACCEPTED" | "DISMISSED" | null>(null);

  async function resolve(status: "ACCEPTED" | "DISMISSED") {
    setLoading(status);
    try {
      await fetch(`/api/exceptions/${exceptionId}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, resolutionNote: note, resolvedBy: "buyer" }),
      });
      window.location.reload();
    } catch {
      setLoading(null);
    }
  }

  if (!expanded) {
    return (
      <Button size="sm" variant="outline" onClick={() => setExpanded(true)} className="shrink-0">
        Resolve
      </Button>
    );
  }

  return (
    <div className="flex flex-col gap-2 shrink-0 w-56">
      <Input
        placeholder="Resolution note (optional)"
        value={note}
        onChange={e => setNote(e.target.value)}
        className="h-7 text-xs"
      />
      <div className="flex gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="flex-1 h-7 text-xs text-green-700 border-green-300 hover:bg-green-50"
          onClick={() => resolve("ACCEPTED")}
          disabled={loading !== null}
        >
          {loading === "ACCEPTED" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 mr-1" />}
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="flex-1 h-7 text-xs text-red-700 border-red-300 hover:bg-red-50"
          onClick={() => resolve("DISMISSED")}
          disabled={loading !== null}
        >
          {loading === "DISMISSED" ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
          Dismiss
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-1.5"
          onClick={() => setExpanded(false)}
          disabled={loading !== null}
        >
          ✕
        </Button>
      </div>
    </div>
  );
}
