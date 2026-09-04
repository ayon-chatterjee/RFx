# Decisions

## What this is

An RFx copilot: a buyer describes a requirement, vendors reply in whatever
format they use (Excel, PDF, Word, a photo of a rate card, a plain email),
the system extracts and normalises every quote to a common basis, and a
buyer can ask natural-language questions and get a defensible award decision.

The one rule the brief set — *the AI loops must be real; don't fake the
extraction, don't fake the reasoning, don't hardcode the answers* — was
treated as load-bearing, not aspirational. Every parser runs against real
binary files (real `.xlsx`, `.pdf`, `.docx`, `.jpg`), not JSON stand-ins. The
one hardcoded shortcut that existed early on — a canned response for the
angled rate-card photo — was deleted outright once found, even though it
meant vision accuracy became genuinely variable instead of a guaranteed demo
moment.

## Architecture: the LLM never computes

Every number on screen is computed by deterministic TypeScript. The LLM's
job is limited to three things: read an unstructured document and propose
structured fields, plan which query a natural-language question maps to, and
narrate a result the code already computed. FX conversion, tax splits,
incoterm normalisation, discount scoping, award scoring — all pure
functions, all unit-tested without a network connection. The analyst route
enforces this by construction: the model picks a tool, a TypeScript executor
runs it, the model narrates numbers it's handed, never numbers it invents.
An arithmetic-integrity test checks this by diffing narrative digits against
the executor's own output — every number written by the model must trace
back to something the code actually computed.

## Abstention over guessing

The single property the brief cared about most: what happens when the
system isn't sure. Three concrete places this shows up: a vendor's price
line with the price physically cropped out of a photograph returns
`ILLEGIBLE` with a null price, never a guessed number — this is a hard gate
even in the LLM-scored test tier, because a fabricated price is worse than
no price. A vendor quoting "per carton" with no stated carton size returns
`UNRESOLVABLE` rather than assuming a pack size. A questionnaire answer like
"BIS certification not applicable under our exemption" is flagged for human
review rather than silently scored as a pass or fail.

## Multi-provider LLM with automatic failover

Originally built against Groq only. Mid-build, cost/quota pressure meant
adding Gemini, OpenRouter, Requesty, and BazaarLink as a fallback chain —
every LLM call tries each configured provider in order and moves to the next
on any failure (bad key, rate limit, quota, or a request a given provider
can't serve). This was validated against a genuine failure, not a simulated
one: Gemini's free-tier quota (20 req/day) was hit mid-session, and the
system correctly failed over to OpenRouter without any observable
degradation in the product. The failover is provider-agnostic — Ollama or
DeepSeek slot into the same chain by setting a base URL and a key.

## What testing this system for real surfaced

Building real fixtures and then actually running the pipeline against them —
instead of trusting a test suite built on fixture-mode shortcuts — surfaced
several bugs that had been invisible for the entire prior life of the
project, because nothing had ever exercised the real code paths:

- The core cost-normalisation engine was never called from the ingestion
  path. Every real-ingested quote had a null landed cost.
- Two guardrails (statistical outlier detection, LLM cost cap) were
  registered but never invoked from anywhere.
- The line-matcher referenced a database column that didn't exist.
- An injection-detection regex flagged ordinary vendor correction emails
  ("please ignore our previous quote") as prompt injection attempts.
- The PDF parser's error handling was scoped too broadly: an LLM failure
  partway through text extraction was silently reinterpreted as "no usable
  text layer," masking the real error behind an unrelated, misleading one.
- The PDF and vision prompts never asked the model for a line number,
  so extracted lines could never be matched back to ground truth — this
  looked like a 0% accuracy score until traced to the actual cause.

None of these were caught by 70 pre-existing tests, because all of them ran
against hand-written JSON fixtures that bypassed the real parsing code
entirely. The two-tier test suite built here — 120 deterministic hard gates
requiring no network or API key, plus a separate LLM-scored tier with
aggregate accuracy thresholds — exists specifically so this class of bug
can't hide again.

## What was deliberately left out

**Full conversational RFx authoring.** The brief's flow describes a buyer
"talking an RFx into existence." Built instead: a free-text box that drafts
line items and a supplier questionnaire via one LLM call, rendered into an
editable table the buyer confirms before anything saves. A full multi-turn
conversational drafting UI would have been a third of the remaining build
for a capability the rest of the system doesn't depend on — extraction and
award quality were the higher-value places to spend the time.

**Real email transport.** SMTP/IMAP config exists in `.env` but the default
path is fixture-based mock mail. Building against a real mail server adds
no signal about extraction or reasoning quality — the parsing pipeline
doesn't care whether a message arrived via IMAP or was read from a JSON
file, so this was consciously deprioritised.

**S3 storage.** The storage layer is a real interface with a local
filesystem implementation and an S3 stub that throws until implemented. The
abstraction is deliberately there so this is a one-file change, not a
redesign — but there was no local-only demo need to actually wire in AWS
credentials.

**Chasing every LLM-scored metric to 100%.** Two Tier-2 checks stayed below
threshold after the underlying bugs were fixed: a footnote discount and one
line's prose-embedded price override, both single-data-point extractions
under real model variance. Forcing these to pass would mean either hard-
coding toward the specific test fixture (the exact anti-pattern the brief
warns against) or spending disproportionate time tuning a prompt for one
line, at the cost of everything else still pending. The scorecard reports
them honestly instead.
