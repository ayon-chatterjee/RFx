import fs from "fs";
import path from "path";

const OUTBOX_DIR = path.join(process.cwd(), "fixtures/outbox");
const INBOX_FILE = path.join(process.cwd(), "fixtures/inbox.json");

export interface MockMessage {
  to: string;
  subject: string;
  body: string;
  from?: string;
  threadToken?: string;
  attachments?: Array<{ filename: string; content: string }>;
}

export function sendMock(msg: MockMessage): void {
  if (!fs.existsSync(OUTBOX_DIR)) fs.mkdirSync(OUTBOX_DIR, { recursive: true });

  const filename = `${Date.now()}-${msg.threadToken ?? "noreply"}.eml`;
  const eml = [
    `From: ${msg.from ?? "rfx@aerchain.internal"}`,
    `To: ${msg.to}`,
    `Subject: ${msg.subject}`,
    `Thread-Token: ${msg.threadToken ?? ""}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    "",
    msg.body,
  ].join("\r\n");

  fs.writeFileSync(path.join(OUTBOX_DIR, filename), eml, "utf-8");
}

export interface InboxMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  threadToken?: string;
  attachments?: Array<{ filename: string; mimeType: string; content: string }>;
  fixtureContent?: string;
}

export function readInbox(): InboxMessage[] {
  if (!fs.existsSync(INBOX_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(INBOX_FILE, "utf-8")) as InboxMessage[];
  } catch {
    return [];
  }
}
