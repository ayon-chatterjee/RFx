-- CreateTable
CREATE TABLE "RfxEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "buyerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "deliveryLocation" TEXT NOT NULL,
    "needByDate" DATETIME NOT NULL,
    "evaluationRubric" TEXT NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "RfxLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "specAttributes" TEXT NOT NULL DEFAULT '{}',
    "quantity" REAL NOT NULL,
    "uom" TEXT NOT NULL,
    "packSize" REAL,
    "hsCode" TEXT,
    "deliveryLocation" TEXT,
    "weightPerUnit" REAL,
    CONSTRAINT "RfxLine_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Questionnaire" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "questions" TEXT NOT NULL,
    CONSTRAINT "Questionnaire_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Vendor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "incoterm" TEXT,
    "gstin" TEXT
);

-- CreateTable
CREATE TABLE "Dispatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "threadToken" TEXT NOT NULL,
    "sentAt" DATETIME,
    "deliveryStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "remindersSent" INTEGER NOT NULL DEFAULT 0,
    "deadline" DATETIME,
    "deadlineTimezone" TEXT,
    CONSTRAINT "Dispatch_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Dispatch_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InboundMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT,
    "vendorId" TEXT,
    "threadToken" TEXT,
    "from" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "receivedAt" DATETIME NOT NULL,
    "attributionConfidence" REAL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "supersedesId" TEXT,
    CONSTRAINT "InboundMessage_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "InboundMessage_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "InboundMessage_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "InboundMessage" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Artifact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "messageId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "classifiedAs" TEXT,
    "storagePath" TEXT NOT NULL,
    CONSTRAINT "Artifact_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "InboundMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "incoterm" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "fxRate" REAL,
    "fxRateDate" DATETIME,
    "validityDays" INTEGER,
    "leadTimeDays" INTEGER,
    "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Quote_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Quote_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "QuoteLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quoteId" TEXT NOT NULL,
    "rfxLineId" TEXT,
    "artifactId" TEXT,
    "rawDescription" TEXT NOT NULL,
    "rawUnitPrice" REAL,
    "rawUom" TEXT,
    "rawCurrency" TEXT,
    "state" TEXT NOT NULL DEFAULT 'QUOTED',
    "normalizedLandedCost" REAL,
    "confidence" REAL,
    "provenance" TEXT NOT NULL,
    "assumptions" TEXT NOT NULL DEFAULT '{}',
    "conflictsWith" TEXT,
    CONSTRAINT "QuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuoteLine_rfxLineId_fkey" FOREIGN KEY ("rfxLineId") REFERENCES "RfxLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "QuoteLine_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "Artifact" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Discount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quoteId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" REAL NOT NULL,
    "scope" TEXT NOT NULL,
    CONSTRAINT "Discount_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Charge" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quoteId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" REAL NOT NULL,
    "scope" TEXT NOT NULL,
    CONSTRAINT "Charge_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "QuestionnaireResponse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quoteId" TEXT NOT NULL,
    "questionnaireId" TEXT NOT NULL,
    "answers" TEXT NOT NULL,
    "gateResult" BOOLEAN,
    "evidence" TEXT NOT NULL DEFAULT '{}',
    CONSTRAINT "QuestionnaireResponse_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuestionnaireResponse_questionnaireId_fkey" FOREIGN KEY ("questionnaireId") REFERENCES "Questionnaire" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Exception" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "quoteLineId" TEXT,
    "rfxLineId" TEXT,
    "type" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "rupeeImpact" REAL,
    "uncertainty" REAL,
    "priority" REAL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolvedBy" TEXT,
    "resolutionNote" TEXT,
    "resolvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Exception_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Exception_quoteLineId_fkey" FOREIGN KEY ("quoteLineId") REFERENCES "QuoteLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Exception_rfxLineId_fkey" FOREIGN KEY ("rfxLineId") REFERENCES "RfxLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Analysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "structuredQuery" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "isSnapshot" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Analysis_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AwardDecision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "allocations" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "overridden" BOOLEAN NOT NULL DEFAULT false,
    "overrideReason" TEXT,
    "snapshotAnalysisId" TEXT,
    "decidedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AwardDecision_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditEvent_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RfxEvent" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "RfxLine_eventId_lineNo_key" ON "RfxLine"("eventId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "Questionnaire_eventId_key" ON "Questionnaire"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "Dispatch_threadToken_key" ON "Dispatch"("threadToken");

-- CreateIndex
CREATE UNIQUE INDEX "Dispatch_eventId_vendorId_key" ON "Dispatch"("eventId", "vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "Artifact_sha256_key" ON "Artifact"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "AwardDecision_eventId_key" ON "AwardDecision"("eventId");
