/**
 * Local storage provider — deterministic, filesystem only, no network.
 */
import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { LocalFsStorage } from "@/lib/storage/local";

const TEST_BASE = path.join(process.cwd(), "storage-test-tmp");

// Point STORAGE_LOCAL_PATH at an isolated scratch dir so this suite never
// touches the real storage/ directory used by the app.
process.env.STORAGE_LOCAL_PATH = TEST_BASE;

afterAll(() => {
  fs.rmSync(TEST_BASE, { recursive: true, force: true });
});

describe("LocalFsStorage", () => {
  it("write then read returns byte-identical content", async () => {
    const storage = new LocalFsStorage();
    const original = Buffer.from("hello storage layer — some bytes: \x00\x01\xff", "binary");
    const storagePath = await storage.write("event1/msg1/test.bin", original);
    const readBack = await storage.read(storagePath);
    expect(readBack.equals(original)).toBe(true);
  });

  it("exists() is false for a key that was never written", async () => {
    const storage = new LocalFsStorage();
    expect(await storage.exists("event1/never/written.xlsx")).toBe(false);
  });

  it("exists() is true immediately after write", async () => {
    const storage = new LocalFsStorage();
    const storagePath = await storage.write("event1/msg2/exists-check.txt", Buffer.from("x"));
    expect(await storage.exists(storagePath)).toBe(true);
  });

  it("rejects a key that attempts to escape the storage base via path traversal", async () => {
    const storage = new LocalFsStorage();
    await expect(
      storage.write("../../../../etc/passwd-test", Buffer.from("malicious"))
    ).rejects.toThrow(/escapes base directory/);
  });

  it("rejects traversal in read() as well as write()", async () => {
    const storage = new LocalFsStorage();
    await expect(storage.read("../../../../etc/passwd")).rejects.toThrow();
  });

  it("distinct keys do not collide", async () => {
    const storage = new LocalFsStorage();
    const pathA = await storage.write("event1/msgA/file.txt", Buffer.from("A"));
    const pathB = await storage.write("event1/msgB/file.txt", Buffer.from("B"));
    expect((await storage.read(pathA)).toString()).toBe("A");
    expect((await storage.read(pathB)).toString()).toBe("B");
  });
});
