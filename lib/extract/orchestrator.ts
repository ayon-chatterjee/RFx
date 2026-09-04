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
import { getStorage } from "@/lib/storage";
import { ExtractorError } from "@/lib/errors";
import { matchQuoteLinesToRfxLines } from "@/lib/match/lineMatcher";
import { normaliseQuote, runOutlierCheck } from "@/lib/normalize/index";
import { extractQuestionnaireAnswers, computeGateResult, type QuestionnaireQuestion } from "./questionnaire";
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
    /** Path (relative to project root) to a real binary file, written by
     * scripts/generate-fixtures.ts. When present, the real file bytes are
     * used instead of the JSON fixture-mode `content` string, so ingestion
     * exercises the actual parser code paths, not the fixture shortcuts. */
    binaryPath?: string;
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

  const questionnaireRow = await db.questionnaire.findUnique({ where: { eventId } });
  const questions: QuestionnaireQuestion[] = questionnaireRow ? JSON.parse(questionnaireRow.questions) : [];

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

    // Process attachments. Vendors who reply with no attachment at all — the
    // brief's "one email that just says '₹42/kg for the 5-ply...'" case —
    // have the quote in the email body itself, so that body is ingested as a
    // virtual plain-text artifact rather than silently dropped.
    const storage = getStorage();
    const attachments = msg.attachments ?? [];
    const contentSources: Array<{ filename: string; mimeType: string; rawContent: Buffer | string }> =
      attachments.length > 0
        ? attachments.map(att => ({
            filename: att.filename,
            mimeType: att.mimeType,
            rawContent: att.binaryPath
              ? fs.readFileSync(path.join(process.cwd(), att.binaryPath))
              : att.content,
          }))
        : [{ filename: `${msg.id}_body.txt`, mimeType: "text/plain", rawContent: cleanBody }];

    for (const src of contentSources) {
      const outcome = await ingestContent({
        eventId,
        msgId: msg.id,
        inboundMessageDbId: inbound.id,
        vendorId: vendor?.id ?? "",
        filename: src.filename,
        mimeType: src.mimeType,
        rawContent: src.rawContent,
        isSupersession: supersedesId !== null,
        storage,
      });
      result.exceptionsCreated += outcome.exceptionsCreated;
      if (outcome.extracted) result.artifactsExtracted++;
    }

    // Questionnaire answers usually arrive in the same email as the quote,
    // not as a separate document — extract them from the message body once
    // a quote exists for this vendor. Gate pass/fail is computed
    // deterministically from the extracted answers, never by the model.
    if (vendor && questions.length > 0) {
      const currentQuote = await db.quote.findFirst({
        where: { eventId, vendorId: vendor.id, isCurrent: true },
        orderBy: { submittedAt: "desc" },
      });
      if (currentQuote) {
        const alreadyAnswered = await db.questionnaireResponse.findFirst({
          where: { quoteId: currentQuote.id },
        });
        if (!alreadyAnswered) {
          try {
            const answers = await extractQuestionnaireAnswers(cleanBody, questions, eventId);
            if (answers.length > 0) {
              const gateResult = computeGateResult(answers, questions);
              await db.questionnaireResponse.create({
                data: {
                  quoteId: currentQuote.id,
                  questionnaireId: questionnaireRow!.id,
                  answers: JSON.stringify(Object.fromEntries(answers.map(a => [a.questionId, a]))),
                  gateResult,
                  evidence: JSON.stringify(answers.map(a => ({ questionId: a.questionId, evidence: a.evidence }))),
                },
              });
            }
          } catch (err) {
            await createException(
              eventId,
              null,
              "PARSE_ERROR",
              `Questionnaire extraction failed for ${vendor.name}: ${err instanceof Error ? err.message : String(err)}`,
            );
            result.exceptionsCreated++;
          }
        }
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

interface IngestContentArgs {
  eventId: string;
  msgId: string;
  inboundMessageDbId: string;
  vendorId: string;
  filename: string;
  mimeType: string;
  rawContent: Buffer | string;
  isSupersession: boolean;
  storage: ReturnType<typeof getStorage>;
}

/** One content blob (a real attachment, or a vendor's plain-text email body
 * treated as a virtual attachment) through: dedup → store → parse → validate
 * → guardrails → persist → line-match. Shared so attachment-bearing and
 * body-only vendor replies go through identical handling. */
async function ingestContent(args: IngestContentArgs): Promise<{ extracted: boolean; exceptionsCreated: number }> {
  const { eventId, msgId, inboundMessageDbId, vendorId, filename, mimeType, rawContent, isSupersession, storage } = args;

  const sha256 = crypto.createHash("sha256")
    .update(Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(rawContent, "utf8"))
    .digest("hex");

  const existing = await db.artifact.findUnique({ where: { sha256 } });
  if (existing) return { extracted: false, exceptionsCreated: 0 };

  const classifiedAs = classifyByMime(mimeType, filename);
  const storageKey = `${eventId}/${msgId}/${filename}`;
  const storagePath = await storage.write(
    storageKey,
    Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(rawContent, "utf8")
  );

  const artifact = await db.artifact.create({
    data: { messageId: inboundMessageDbId, filename, mimeType, sha256, classifiedAs, storagePath },
  });

  try {
    const parserCtx = { artifactId: artifact.id, filename, mimeType, storagePath, content: rawContent, eventId };
    const parser = getParser(parserCtx);
    const extracted = await parser.parse(parserCtx);

    const parsed = ExtractedQuoteSchema.safeParse(extracted);
    if (!parsed.success) {
      await createException(eventId, null, "UNRESOLVABLE_UOM", `Extraction schema validation failed: ${parsed.error.message}`);
      return { extracted: false, exceptionsCreated: 1 };
    }

    const extractGuards = await runGuardrails("extract", {
      stage: "extract",
      eventId,
      artifactId: artifact.id,
      extractedValue: extracted,
    });
    if (worstResult(extractGuards) === "block") {
      await createException(eventId, null, "UNRESOLVABLE_UOM", "Extract guardrail blocked result");
      return { extracted: false, exceptionsCreated: 1 };
    }

    // Persist to Quote + QuoteLines, then resolve each line to its canonical
    // RfxLine (spec/UoM/description matching; ambiguous or unmatched lines
    // become AMBIGUOUS_MATCH exceptions, not silent gaps), then run the
    // deterministic normalisation engine (FX/UoM/incoterm/tax → landed INR)
    // and flag statistical outliers against peer vendor prices.
    const quoteId = await persistExtractedQuote(eventId, vendorId, artifact.id, extracted, isSupersession);
    let matchExceptions = 0;
    if (quoteId) {
      const matches = await matchQuoteLinesToRfxLines(eventId, quoteId);
      matchExceptions = matches.filter(m => m.isAmbiguous || m.rfxLineId === null).length;
      const normalised = await normaliseQuote(eventId, quoteId);
      await runOutlierCheck(eventId, quoteId, normalised);
    }
    return { extracted: true, exceptionsCreated: matchExceptions };
  } catch (err) {
    // Graceful degradation — a failing artifact becomes an open exception,
    // never a crashed run or a silently-dropped document.
    const isExtractorError = err instanceof ExtractorError;
    await createException(
      eventId,
      null,
      isExtractorError ? "PARSE_ERROR" : "UNRESOLVABLE_UOM",
      `Parser error for ${filename}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { extracted: false, exceptionsCreated: 1 };
  }
}

async function persistExtractedQuote(
  eventId: string,
  vendorId: string,
  artifactId: string,
  extracted: ExtractedQuote,
  isSupersession: boolean,
): Promise<string | null> {
  if (!vendorId) return null;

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

  // Persist quote lines (rfxLineId resolved by the line matcher, called by the
  // orchestrator right after this returns — see matchQuoteLinesToRfxLines)
  for (const line of extracted.lines) {
    const quoteLine = await db.quoteLine.create({
      data: {
        quoteId: quote.id,
        artifactId,
        rawDescription: line.rawDescription.value,
        rawUnitPrice: line.rawUnitPrice.value,
        rawUom: line.rawUom.value,
        rawCurrency: line.rawCurrency.value,
        vendorLineRef: line.vendorLineRef || null,
        state: line.state,
        confidence: Math.min(line.rawUnitPrice.confidence, line.rawDescription.confidence),
        provenance: JSON.stringify(line.rawUnitPrice.provenance),
        assumptions: JSON.stringify(line.assumptions ?? {}),
      },
    });

    // A line whose own currency disagrees with the document's dominant
    // currency (e.g. a stray ¥ annotation on an otherwise USD rate card) is
    // genuinely ambiguous — flag it deterministically rather than trusting
    // the extraction confidence alone to catch it.
    const docCurrency = extracted.currency.value?.toUpperCase();
    const lineCurrency = line.rawCurrency.value?.toUpperCase();
    if (line.state === "QUOTED" && docCurrency && lineCurrency && lineCurrency !== docCurrency) {
      await db.exception.create({
        data: {
          eventId,
          quoteLineId: quoteLine.id,
          type: "CURRENCY_INFERRED",
          reason: `Line currency "${lineCurrency}" differs from the document's dominant currency "${docCurrency}" — verify before use.`,
          status: "OPEN",
        },
      });
    }
  }

  return quote.id;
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
