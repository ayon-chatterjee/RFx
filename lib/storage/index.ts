import { LocalFsStorage } from "./local";
import { S3Storage } from "./s3";

export interface StorageProvider {
  /** Writes bytes under `key` and returns the storagePath to persist on the Artifact row. */
  write(key: string, buffer: Buffer): Promise<string>;
  read(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  /** URL a client can GET to retrieve the object (used by the download route). */
  url(key: string): string;
}

let cached: StorageProvider | null = null;

export function getStorage(): StorageProvider {
  if (cached) return cached;
  cached = process.env.STORAGE_PROVIDER === "s3" ? new S3Storage() : new LocalFsStorage();
  return cached;
}
