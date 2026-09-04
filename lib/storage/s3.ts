import type { StorageProvider } from "./index";

/**
 * S3-compatible storage stub. Not implemented — this project only ever runs
 * against local storage. Kept as a real class (not a comment) so the
 * StorageProvider interface has a second implementation to type-check against,
 * and so wiring in an actual S3 SDK later is a contained, single-file change.
 */
export class S3Storage implements StorageProvider {
  constructor() {
    if (
      !process.env.S3_BUCKET ||
      !process.env.S3_REGION ||
      !process.env.S3_ACCESS_KEY ||
      !process.env.S3_SECRET_KEY
    ) {
      throw new Error(
        "S3Storage requires S3_BUCKET, S3_REGION, S3_ACCESS_KEY and S3_SECRET_KEY to be set"
      );
    }
  }

  async write(): Promise<string> {
    throw new Error("S3Storage.write: not implemented — set STORAGE_PROVIDER=local");
  }

  async read(): Promise<Buffer> {
    throw new Error("S3Storage.read: not implemented — set STORAGE_PROVIDER=local");
  }

  async exists(): Promise<boolean> {
    throw new Error("S3Storage.exists: not implemented — set STORAGE_PROVIDER=local");
  }

  url(key: string): string {
    return `https://${process.env.S3_BUCKET}.s3.${process.env.S3_REGION}.amazonaws.com/${encodeURIComponent(key)}`;
  }
}
