import type { ExtractedQuote } from "@/lib/extract/schemas";

export interface ParserContext {
  artifactId: string;
  filename: string;
  mimeType: string;
  storagePath: string;
  // Raw content buffer or string depending on type
  content: Buffer | string;
  // Threads token spend into the per-event cost-cap guardrail (lib/guardrails/costCap.ts)
  eventId?: string;
  // Additional context passed to the parser
  rfxLines?: Array<{
    id: string;
    lineNo: number;
    description: string;
    uom: string;
    specAttributes: Record<string, unknown>;
  }>;
}

export interface Parser {
  readonly id: string;
  readonly supportedMimeTypes: string[];
  /** Return true if this parser should handle the given artifact */
  canHandle(ctx: ParserContext): boolean;
  parse(ctx: ParserContext): Promise<ExtractedQuote>;
}

// Registry — adding a parser = adding one file and one entry here
const parsers: Parser[] = [];

export function registerParser(parser: Parser): void {
  parsers.push(parser);
}

export function getParser(ctx: ParserContext): Parser {
  const match = parsers.find(p => p.canHandle(ctx));
  if (!match) {
    throw new Error(`No parser registered for mime type "${ctx.mimeType}" / file "${ctx.filename}"`);
  }
  return match;
}

export function listParsers(): readonly Parser[] {
  return parsers;
}
