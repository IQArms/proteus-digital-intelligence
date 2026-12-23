# Data model

Schema version: `proteus-pillar2/1.0`. Storage layout (object storage, private prefix `data/`):

The storage backend is replaceable without changing this logical schema. OpenKBS and independent
S3-compatible backends must preserve the `data/` prefix, JSON documents, ETags, `If-Match` updates and
`If-None-Match: *` create-only writes. No automatic migration or historical-record rewrite is performed.

For the Windows pilot, `functions/api/lib/sqlite-store.mjs` provides an opt-in local backend. It stores
the same logical keys and JSON documents in `storage_objects`; the integer `version` is exposed as a
SQLite ETag (`"sqlite-vN"`). SQLite is not selected by default and no S3/OpenKBS records are migrated.

The local adapter configures WAL journaling, `synchronous=FULL` and a busy timeout. It rejects unsafe
database paths and protects sealed runs, snapshots and audit records from normal overwrite operations.
It is a storage foundation only: atomic job claim, transactional quota reservation, duplicate-worker
prevention and graceful shutdown remain future Phase 9B/2B work.

Quota records use `data/provider-quotas/{provider}/{scope}.json`. They contain provider scope, period,
configured limit, reserved and confirmed usage, reservation records and status. Reservations are
ETag-protected; uncertain provider outcomes remain `unknown` and are not silently refunded.

Worker leases are stored on job records. Worker updates require the current lease ID, owner, unexpired
lease and ETag. Expired `running` jobs may be conditionally reclaimed; stale workers cannot update them.

Quota-paused jobs use status `waiting_for_quota` with `waitingProvider`, `waitingReason`, `nextAttemptAt`,
`lastProviderError` and `pauseCount`. Restart recovery resumes only jobs whose `nextAttemptAt` is eligible;
completed research objects and unknown quota reservations remain unchanged.

Jobs are stored as `data/jobs/{jobId}.json` and contain lifecycle state, research run reference,
idempotency key, progress, retry count, and a time-limited lease. Jobs do not replace or alter research
run, evidence, source, snapshot, or audit schemas.

| Key | Content |
|---|---|
| `data/orgs/{orgId}.json` | Organization |
| `data/runs/{orgId}/{runId}.json` | Research run (steps, limitations, gaps, conflicts, summary, usage) |
| `data/evidence/{orgId}/{runId}.json` | Array of evidence records of the run |
| `data/sources/{orgId}/{runId}.json` | Array of sources of the run |
| `data/audit/{orgId or system}/{timestamp}_{rand}.json` | One audit event per object (append-only) |
| `data/settings.json` | Categories, research settings, integration mapping |
| `data/users.json` | Users (token stored only as SHA-256 hash) |

## Organization
`id, name, website, country, sector, orgType, externalRef (PROTEUS platform ID), createdAt, createdBy, lastRunId, lastRunAt`

## Research run
`id, orgId, status (running|completed|completed_with_limitations), lang, createdAt, createdBy, completedAt,
config {searchModel, synthesisModel, categories[]}, steps[] {id, type, categoryId, status, startedAt, finishedAt, error, queries[], stats},
limitations[], gaps {categoryId: [text]}, conflicts [{ids[], explanation}], summary {text, aiGenerated, model},
opportunities {categoryId: [text]}, usage {credits, promptTokens, outputTokens}, stats {evidence, sources}`

## Evidence record
| Field | Meaning |
|---|---|
| `id` | Evidence ID |
| `orgId`, `runId` | Organization and research run |
| `category` | Capability category id |
| `finding` | Finding description |
| `evidenceType` | `observed_fact` · `organizational_claim` · `ai_inference` |
| `stage` | `deployed` · `pilot` · `announced` · null (plans vs experiments vs deployment) |
| `sourceIds[]` | All supporting sources; first is the primary source |
| `sourceTitle`, `sourceUrl`, `publisher`, `publishedDate`, `retrievedAt` | Primary source provenance |
| `excerpt`, `excerptKind` | `verbatim` (from the retrieved page) or `ai_summary` (of grounded sources) |
| `reliability {tier, note}` | `official` · `institutional` · `third_party` · `none` (rule-based, by publisher domain) |
| `aiGenerated` | Statement wording produced by AI |
| `aiInterpretation` | AI interpretation, if any |
| `method` | `site_observation` · `grounded_search` |
| `origin` | `public` (Phase 3 adds `internal`) |
| `flags[]` | `unsupported` · `possibly_outdated` · `conflict` |
| `verificationStatus` | `unverified` (default) · `verified` · `rejected` (human reviewers only) |
| `reviewedBy`, `reviewedAt`, `reviewerComments[] {by, userId, at, text}` | Review trail |

The six evidence states of the specification map as follows: OBSERVED FACT / ORGANIZATIONAL CLAIM /
AI INFERENCE → `evidenceType`; VERIFIED / UNVERIFIED / REJECTED → `verificationStatus`. The two
dimensions are independent of each other and of `reliability`.

## Source
`id, orgId, runId, url, title, publisher, publishedDate, retrievedAt, method, origin, pageType, reliability, usedBy[evidenceId]`

## Capability map (computed, not stored)
Per category: `status (evidence_available | further_assessment_required | not_publicly_observable)`,
counts by type and verification status, indicator evidence IDs, source IDs, gaps, AI opportunities.

---

# Methodology 1.1 (`proteus-pillar2/1.1`)

Runs created from Phase 1.1 on carry `schemaVersion: "proteus-pillar2/1.1"`. Runs **without** a
`schemaVersion` are historical 1.0 runs: read-only (review → 409), exported in the 1.0 format with a
`historicalNotice`, and shown with a "historical" banner. They are never migrated or rewritten.

## Additional storage keys

| Key | Content |
|---|---|
| `data/hypotheses/{orgId}/{runId}.json` | Statements that could not be supported (kept apart from evidence) |
| `data/passages/{orgId}/{runId}.json` | Retrieved page passages used for quote checks (internal, never exported) |
| `data/snapshots/{orgId}/{runId}.json` | Immutable research-output snapshot, written once when the run is sealed |
| `data/backup/phase1.0/...` | Byte copy + SHA256SUMS of the historical run taken before 1.1 |

## Research run (1.1 additions)
`schemaVersion, methodologyVersion ("pillar2-discovery/1.1"), taxonomy {version, hash, categories[]},
previousRunId (the org's prior run; runs are never overwritten), identity {name, legalName, domains, variants…},
queryPlan[] {id, categoryId, kind (official|broad|source_type), sourceType?, query, status (planned|executed|not_executed|failed|service_unavailable), linkCount},
coverage {categoryId: {status, queries, links, retrieved, analyzed}}, usage {credits, calls[] {step, role, model, credits, basis}},
sealed, sealedAt, integrity {algorithm, researchOutput (sha256 of evidence+sources+hypotheses at sealing), counts, note}, annotation?`

Coverage status: `not_attempted · completed_no_sources · completed_with_sources · site_observation_only · failed · service_unavailable`.

## Evidence record (1.1)
In addition to the 1.0 provenance fields:

| Field | Meaning |
|---|---|
| `methodologyVersion`, `taxonomyVersion`, `fingerprint` | Versioning; fingerprint = hash(canonical URL + normalized quote), stable across runs |
| `finding`, `findingLanguage`, `findingOriginal`, `findingOriginalLanguage`, `translation {machineTranslated, from, to, model}` | Statement and its language; machine translation is labelled |
| `quote`, `quoteLanguage`, `quoteTranslation` | Verbatim quote from the retrieved page (checked by the system) |
| `sourceId`, `sourceType`, `relationship`, `identityStatus`, `originalUrl` | Source classification and organization identity |
| `nature` | `organizational_claim · technical_observation · third_party_report` (decided by rules; `natureAiSuggestion` kept separately) |
| `stage`, `stageBasis` / `reportedDate`, `dateBasis` | Only from the quote (or page metadata for dates); otherwise null |
| `checks` | `sourceRetrieved`, `quoteFound`, `identity`, `semanticSupport {verdict, overstated, aiAssisted:true, model}`, `quality {issues[]}` |
| `admission {status, reasons[], release?}` | `evidence` · `quarantined` (system admission; not a human decision) |
| `regulatory {topics[], basis, systemVerified:false}` | Regulatory/compliance statements are recorded as published, never verified |
| `review {sourceExists, supportConfirmed, natureConfirmed, capabilityVerified}` | Human review layers, each `{decision, by, at, justification}`; `reviewHistory[]` |
| `verificationStatus` | Derived: `verified` only when `capabilityVerified` is confirmed by a reviewer |
| `classificationHistory[]`, `findingRevision` | Reviewer reclassification / narrowing, with justification |

Admission rules: **evidence** = retrieved + quote found + semantic "supports" + identity confirmed + no
quality issue. **Hypothesis** (stored in `hypotheses/`) = source not retrieved, quote not found, quote does not
support / contradicts, or a different organization. Everything else is **quarantined** with reason codes.

## Source (1.1)
`canonicalUrl, originalUrl, fingerprint, sourceType, personalProfile, relationship, language, retrieval {status, httpStatus, at},
identity {status (confirmed|probable|ambiguous|mismatch|unknown), signals[], review?}, identityHistory[]`.
Identity confirmation is separate from evidence validation and from capability verification.

## Immutability
After the last step a run is **sealed**: the research output hash and a snapshot are written once, and no
research step can run or be retried. Human review adds review fields and audit events only; it never
alters the snapshot. A new assessment is always a new run with `previousRunId`. See `LONGITUDINAL.md`.

# Methodology 1.2 (`pillar2-discovery/1.2`)

Schema version stays `proteus-pillar2/1.1`; all additions are optional fields, so 1.1 runs and the
historical 1.0 run are read and exported unchanged with their original `methodologyVersion`.
The run sealing workflow is unchanged.

* **Search timeout and retry.** Each discovery search attempt is limited to 75 s (`SEARCH_TIMEOUT_MS`).
  After a *timeout* exactly one automatic retry is made (`SEARCH_MAX_ATTEMPTS = 2`); HTTP and other
  errors are not retried. Every attempt is recorded, on success and on failure, in
  `run.steps[i].searchAttempts` and `run.coverage[cat].searchAttempts`:
  `{ n, startedAt, durationMs, timeoutMs, outcome: "ok" | "timeout" | "error", error? }`.
  Step stats add `searchAttempts` (count).
* **Marketplace listing filter** (`marketplaceExclusion` in `lib/discovery.mjs`, rule-based, no AI).
  Before retrieval, individual product / search / category listings on general marketplaces (eBay,
  Amazon, AliExpress, Alibaba, Etsy, Temu, Walmart, Mercado Libre, Allegro, Vatera, Jófogás, OLX)
  are excluded **unless** the search title names the organization, its legal name, a product or its
  domain (those go on to normal identity matching). Never excluded: the official domain and its
  hosts, the organization's own profiles, app stores, marketplace store/seller pages, and every
  non-marketplace page. Excluded links are not fetched and get no source record; each is recorded in
  `run.coverage[cat].excludedLinks`: `{ url, host, marketplace, rule: "marketplace_product_listing",
  reason, searchTitle }`. Step stats add `excluded` (count). The JSON export carries `coverage`.
* **Sealed runs in the UI.** "Retry step" is not shown on sealed runs; a HU/EN notice explains that
  the run is immutable and that a new run is needed to fill a gap (the API already refused).
## Concurrency and conditional writes

Mutable JSON objects use the storage object's ETag as an optimistic concurrency token. Reads that participate in an update use `getJsonWithEtag`; writes use `If-Match` (or `If-None-Match: *` for create-only objects). A stale conditional write is surfaced as application-level `CONCURRENT_MODIFICATION` / HTTP 409 and must not overwrite newer data. Legacy documents do not need revision metadata: their current S3 ETag is the initial token.

S3 does not provide a transaction across multiple objects. For multi-object research steps, supporting objects may be written before the run record. The run record is the completion marker and is written last. Partial supporting objects are retained for diagnosis and recovery; they are not silently deleted or treated as a completed run.
