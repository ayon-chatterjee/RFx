/**
 * Typed extraction failure. Thrown by parsers on corrupt/unsupported/
 * unreadable input so the orchestrator can catch it and record a structured
 * Exception row instead of crashing the ingestion run.
 */
export class ExtractorError extends Error {
  constructor(public readonly reason: string, options?: ErrorOptions) {
    super(reason, options);
    this.name = "ExtractorError";
  }
}
