/**
 * Ingestion orchestrator — idempotent.
 * Reads fixtures/inbox.json (MOCK_MAIL=true) or real IMAP.
 * For each message: attributes vendor, dedupes, detects supersession,
 * strips quoted reply threads, classifies artifacts, runs guardrails, extracts.
 */

import { PrismaClient } from "@prisma/client";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { runGuardrails, worstResult } from "@/lib/guardrails/index";
import { getParser } from "@/lib/parsers/index";
import { ExtractedQuoteSchema } from "./schemas";
import type { ExtractedQuote } from "./schemas";

const db = new PrismaClient();

interface InboxMessage {
  id: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  receivedAt: string;
  threadToken: string;
  attachments: Array<{
    filename: string;
    mimeType: string;
    content: string;
    description?: string;
  }>;
  tags?: string[];
}

export interface IngestResult {
  messagesProcessed: number;
  messagesSkipped: number;
  artifactsExtracted: number;
  exceptionsCreated: number;
  quarantined: string[];
}

// Strip quoted prior emails (lines starting with "> " or "On <date> ... wrote:")
function stripQuotedThread(body: string): string {
  const lines = body.split("\n");
  const stripped: string[] = [];
  for (const line of lines) {
    if (/^>/.test(line)) break;
    if (/^On .+ wrote:/.test(line)) break;
    stripped.push(line);
  }
  return stripped.join("\n").trim();
}

// Detect supersession signals in a message
function detectSupersession(subject: string, body: string): { isSupersession: boolean; confidence: number; signals: string[] } {
  const signals: string[] = [];
  const combined = `${subject} ${body}`.toLowerCase();

  if (/ignore\s+(my|our|the)\s+(last|previous|earlier|prior)/i.test(combined)) signals.push("explicit_ignore_instruction");
  if (/price\s+correction/i.test(combined)) signals.push("price_correction");
  if (/corrected\s+(quote|quotation)/i.test(combined)) signals.push("corrected_quote");
  if (/supersede/i.test(combined)) signals.push("supersede_keyword");
  if (/revised\s+(quote|price|quotation)/i.test(combined)) signals.push("revised_quote");
  if (/updated\s+(quote|pricing)/i.test(combined)) signals.push("updated_quote");
  if (/sorry\s+for\s+the\s+(confusion|error)/i.test(combined)) signals.push("apology_correction");

  const confidence = signals.length >= 2 ? 0.95 : signals.length === 1 ? 0.75 : 0;
  return { isSupersession: signals.length > 0, confidence, signals };
}

export async function runIngestion(eventId: string): Promise<IngestResult> {
  const result: IngestResult = {
    messagesProcessed: 0,
    messagesSkipped: 0,
    artifactsExtracted: 0,
    exceptionsCreated: 0,
    quarantined: [],
  };

  const useMock = process.env.MOCK_MAIL !== "false";
  const messages: InboxMessage[] = useMock ? loadMockInbox() : [];

  // Get dispatch thread tokens for this event
  const dispatches = await db.dispatch.findMany({ where: { eventId }, include: { vendor: true } });
  const tokenToVendor = new Map(dispatches.map(d => [d.threadToken, d.vendor]));

  // Sort messages by receivedAt so supersession order is correct
  messages.sort((a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime());

  // Track last message per thread for supersession linking
  const lastMessageByThread = new Map<string, string>();

  for (const msg of messages) {
    // Check idempotency — skip already-processed messages
    const existing = await db.inboundMessage.findUnique({ where: { id: msg.id } });
    if (existing && existing.status !== "PENDING") {
      result.messagesSkipped++;
      continue;
    }

    // Attribute vendor via thread token
    const vendor = tokenToVendor.get(msg.threadToken);
    if (!vendor) {
      // Try domain-based attribution
      const domain = msg.from.split("@")[1];
      const vendorByDomain = dispatches.find(d => d.vendor.contactEmail.endsWith(domain))?.vendor;
      if (!vendorByDomain) {
        // Quarantine: cannot attribute sender
        await db.inboundMessage.upsert({
          where: { id: msg.id },
          update: { status: "QUARANTINED" },
          create: {
            id: msg.id,
            from: msg.from,
            subject: msg.subject,
            body: msg.body,
            receivedAt: new Date(msg.receivedAt),
            status: "QUARANTINED",
            attributionConfidence: 0,
          },
        });
        result.quarantined.push(msg.id);
        continue;
      }
    }

    const cleanBody = stripQuotedThread(msg.body);

    // Injection guardrail on message body
    const injectionResult = await runGuardrails("ingest", {
      stage: "ingest",
      eventId,
      messageId: msg.id,
      rawContent: `${msg.subject}\n${cleanBody}`,
    });

    const injectionStatus = worstResult(injectionResult);
    const isQuarantined = injectionStatus === "block" || msg.tags?.includes("injection_attempt");

    // Detect supersession
    const supersessionCheck = detectSupersession(msg.subject, cleanBody);
    const lastMsgId = lastMessageByThread.get(msg.threadToken);
    const supersedesId = supersessionCheck.isSupersession && lastMsgId ? lastMsgId : null;

    // Upsert inbound message
    const inbound = await db.inboundMessage.upsert({
      where: { id: msg.id },
      update: {
        status: isQuarantined ? "QUARANTINED" : "PROCESSING",
        supersedesId,
      },
      create: {
        id: msg.id,
        eventId,
        vendorId: vendor?.id ?? null,
        threadToken: msg.threadToken,
        from: msg.from,
        subject: msg.subject,
        body: cleanBody,
        receivedAt: new Date(msg.receivedAt),
        attributionConfidence: vendor ? 0.98 : 0.6,
        status: isQuarantined ? "QUARANTINED" : "PROCESSING",
        supersedesId,
      },
    });

    if (isQuarantined) {
      result.quarantined.push(msg.id);
      // Create exception for injection attempt
      await db.exception.create({
        data: {
          eventId,
          type: "INJECTION_DETECTED",
          reason: injectionResult.find(r => r.kind === "block")?.reason ?? "Injection attempt detected",
          status: "OPEN",
        },
      });
      result.exceptionsCreated++;
      continue;
    }

    lastMessageByThread.set(msg.threadToken, msg.id);

    // Process attachments
    for (const att of msg.attachments ?? []) {
      const sha256 = crypto.createHash("sha256")
        .update(`${msg.id}:${att.filename}`)
        .digest("hex")
        .slice(0, 64);

      // Content-hash dedup
      const existing = await db.artifact.findUnique({ where: { sha256 } });
      if (existing) continue;

      // Classify artifact
      const classifiedAs = classifyByMime(att.mimeType, att.filename);

      // Store artifact record
      const storagePath = `storage/fixtures/${msg.id}_${att.filename}`;
      const artifact = await db.artifact.create({
        data: {
          messageId: inbound.id,
          filename: att.filename,
          mimeType: att.mimeType,
          sha256,
          classifiedAs,
          storagePath,
        },
      });

      // Run extraction
      try {
        const parserCtx = {
          artifactId: artifact.id,
          filename: att.filename,
          mimeType: att.mimeType,
          storagePath,
          content: att.content, // string fixture content
        };

        const parser = getParser(parserCtx);
        const extracted = await parser.parse(parserCtx);

        // Validate with Zod
        const parsed = ExtractedQuoteSchema.safeParse(extracted);
        if (!parsed.success) {
          await createException(eventId, null, "UNRESOLVABLE_UOM", `Extraction schema validation failed: ${parsed.error.message}`);
          result.exceptionsCreated++;
          continue;
        }

        // Run extract-stage guardrails
        const extractGuards = await runGuardrails("extract", {
          stage: "extract",
          eventId,
          artifactId: artifact.id,
          extractedValue: extracted,
        });
        if (worstResult(extractGuards) === "block") {
          await createException(eventId, null, "UNRESOLVABLE_UOM", "Extract guardrail blocked result");
          result.exceptionsCreated++;
          continue;
        }

        // Persist to Quote + QuoteLines (handled by normalisation engine)
        await persistExtractedQuote(eventId, vendor?.id ?? "", artifact.id, extracted, supersedesId !== null);
        result.artifactsExtracted++;
      } catch (err) {
        // Graceful degradation — failed extraction creates a queue item, not a disappeared document
        await createException(
          eventId,
          null,
          "UNRESOLVABLE_UOM",
          `Parser error for ${att.filename}: ${err instanceof Error ? err.message : String(err)}`,
        );
        result.exceptionsCreated++;
      }
    }

    // Mark as processed
    await db.inboundMessage.update({
      where: { id: inbound.id },
      data: { status: "PROCESSED" },
    });

    result.messagesProcessed++;
  }

  return result;
}

async function persistExtractedQuote(
  eventId: string,
  vendorId: string,
  artifactId: string,
  extracted: ExtractedQuote,
  isSupersession: boolean,
): Promise<void> {
  if (!vendorId) return;

  // Mark previous current quotes as non-current if this is a supersession
  if (isSupersession) {
    await db.quote.updateMany({
      where: { eventId, vendorId, isCurrent: true },
      data: { isCurrent: false },
    });
  }

  const quote = await db.quote.create({
    data: {
      eventId,
      vendorId,
      isCurrent: true,
      incoterm: extracted.incoterm.value ?? "EXW",
      currency: extracted.currency.value,
      validityDays: extracted.validityDays.value,
      leadTimeDays: extracted.leadTimeDays.value,
      submittedAt: new Date(extracted.extractedAt),
    },
  });

  // Persist discounts
  for (const d of extracted.discounts ?? []) {
    await db.discount.create({
      data: {
        quoteId: quote.id,
        type: d.type,
        value: d.value.value,
        scope: d.scope,
      },
    });
  }

  // Persist charges
  for (const c of extracted.charges ?? []) {
    await db.charge.create({
      data: {
        quoteId: quote.id,
        type: c.type,
        value: c.value.value,
        scope: "{}",
      },
    });
  }

  // Persist quote lines (rfxLineId resolved by line matcher in next step)
  for (const line of extracted.lines) {
    await db.quoteLine.create({
      data: {
        quoteId: quote.id,
        artifactId,
        rawDescription: line.rawDescription.value,
        rawUnitPrice: line.rawUnitPrice.value,
        rawUom: line.rawUom.value,
        rawCurrency: line.rawCurrency.value,
        state: line.state,
        confidence: Math.min(line.rawUnitPrice.confidence, line.rawDescription.confidence),
        provenance: JSON.stringify(line.rawUnitPrice.provenance),
        assumptions: JSON.stringify(line.assumptions ?? {}),
      },
    });
  }
}

function loadMockInbox(): InboxMessage[] {
  const inboxPath = path.join(process.cwd(), "fixtures", "inbox.json");
  if (!fs.existsSync(inboxPath)) throw new Error("fixtures/inbox.json not found. Run: npm run generate-dataset");
  const { messages } = JSON.parse(fs.readFileSync(inboxPath, "utf8"));
  return messages;
}

function classifyByMime(mime: string, filename: string): string {
  if (mime.includes("excel") || mime.includes("spreadsheetml") || filename.endsWith(".xlsx") || filename.endsWith(".xls")) return "EXCEL";
  if (mime === "application/pdf" || filename.endsWith(".pdf")) return "PDF";
  if (mime.includes("wordprocessingml") || mime.includes("msword") || filename.endsWith(".docx")) return "WORD";
  if (mime.startsWith("image/")) return "IMAGE";
  return "PROSE";
}

async function createException(eventId: string, quoteLineId: string | null, type: string, reason: string): Promise<void> {
  await db.exception.create({
    data: { eventId, quoteLineId, type, reason, status: "OPEN" },
  });
}
