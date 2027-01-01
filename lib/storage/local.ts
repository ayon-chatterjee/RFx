import fs from "fs";
import path from "path";
import type { StorageProvider } from "./index";

export class LocalFsStorage implements StorageProvider {
  private base: string;

  constructor() {
    this.base = path.resolve(process.env.STORAGE_LOCAL_PATH ?? "./storage", "artifacts");
  }

  /** Resolves `key` under the storage base and rejects any attempt to escape it (path traversal). */
  private resolveSafe(key: string): string {
    const full = path.resolve(this.base, key);
    const rel = path.relative(this.base, full);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Storage key escapes base directory: "${key}"`);
    }
    return full;
  }

  async write(key: string, buffer: Buffer): Promise<string> {
    const full = this.resolveSafe(key);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, buffer);
    return full;
  }

  async read(key: string): Promise<Buffer> {
    return fs.promises.readFile(this.resolveSafe(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      const full = this.resolveSafe(key);
      await fs.promises.access(full, fs.constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  url(key: string): string {
    return `/api/storage/${encodeURIComponent(key)}`;
  }
}
