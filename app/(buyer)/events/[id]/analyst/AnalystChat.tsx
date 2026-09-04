"use client";
import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Send, Loader2, Bot, User, Lightbulb } from "lucide-react";
import AnalystResultView from "./AnalystResultView";

interface HistoryEntry {
  id: string;
  question: string;
  narrative: string;
  createdAt: string;
}

interface Props {
  eventId: string;
  history: HistoryEntry[];
}

const SUGGESTED_QUESTIONS = [
  "Show vendor coverage summary",
  "Who has the cheapest price per line?",
  "Compare all vendors",
  "Summarise open exceptions",
  "What is the total landed cost?",
];

interface Message {
  role: "user" | "assistant";
  content: string;
  id: string;
  result?: Record<string, unknown>;
}

export default function AnalystChat({ eventId, history }: Props) {
  const [messages, setMessages] = useState<Message[]>(() =>
    history.flatMap(h => [
      { role: "user" as const, content: h.question, id: `${h.id}-q` },
      { role: "assistant" as const, content: h.narrative, id: `${h.id}-a` },
    ])
  );
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function send(question: string) {
    const trimmed = question.trim();
    if (!trimmed || loading) return;

    const userMsg: Message = { role: "user", content: trimmed, id: Date.now().toString() };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/analyst", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, question: trimmed }),
      });
      const data = await res.json() as { narrative: string; analysisId: string; result?: Record<string, unknown> };
      setMessages(prev => [...prev, {
        role: "assistant",
        content: data.narrative ?? "No result",
        id: data.analysisId ?? Date.now().toString() + "-a",
        result: data.result,
      }]);
    } catch {
      setMessages(prev => [...prev, {
        role: "assistant",
        content: "Sorry, something went wrong. Please try again.",
        id: Date.now().toString() + "-err",
      }]);
    } finally {
      setLoading(false);
    }
  }

  function handleKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(input);
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-220px)] min-h-[500px]">
      {/* Messages */}
      <ScrollArea className="flex-1 border rounded-lg bg-gray-50">
        <div className="p-4 flex flex-col gap-4">
          {messages.length === 0 && (
            <div className="text-center py-12 text-gray-400">
              <Bot className="h-10 w-10 mx-auto mb-3 text-gray-300" />
              <p className="font-medium">RFx Analyst</p>
              <p className="text-sm mt-1">Ask about costs, coverage, vendors, or exceptions</p>
            </div>
          )}

          {messages.map(msg => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {msg.role === "assistant" && (
                <div className="h-7 w-7 rounded-full bg-blue-100 flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="h-4 w-4 text-blue-600" />
                </div>
              )}
              <div className={msg.role === "assistant" ? "max-w-[92%] flex flex-col" : "max-w-[80%]"}>
                <div
                  className={`rounded-lg px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                    msg.role === "user"
                      ? "bg-blue-600 text-white"
                      : "bg-white border text-gray-800 font-mono text-xs"
                  }`}
                >
                  {msg.content}
                </div>
                {msg.role === "assistant" && msg.result && <AnalystResultView result={msg.result} />}
              </div>
              {msg.role === "user" && (
                <div className="h-7 w-7 rounded-full bg-gray-200 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="h-4 w-4 text-gray-600" />
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex gap-3 justify-start">
              <div className="h-7 w-7 rounded-full bg-blue-100 flex items-center justify-center shrink-0">
                <Bot className="h-4 w-4 text-blue-600" />
              </div>
              <div className="bg-white border rounded-lg px-4 py-3 flex items-center gap-2 text-sm text-gray-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Analysing…
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Suggested questions */}
      {messages.length === 0 && (
        <div className="flex flex-wrap gap-2 mt-3">
          {SUGGESTED_QUESTIONS.map(q => (
            <button
              key={q}
              onClick={() => send(q)}
              className="flex items-center gap-1.5 text-xs border rounded-full px-3 py-1.5 bg-white hover:border-blue-400 hover:text-blue-600 transition-colors"
            >
              <Lightbulb className="h-3 w-3" />
              {q}
            </button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="flex gap-2 mt-3">
        <Textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKey}
          placeholder="Ask about costs, vendors, exceptions… (Enter to send)"
          className="resize-none h-16 text-sm"
          disabled={loading}
        />
        <Button
          onClick={() => send(input)}
          disabled={loading || !input.trim()}
          className="h-16 px-4 shrink-0"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );
}
