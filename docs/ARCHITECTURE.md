# Architecture

## Components

```
Browser (site/)  ──HTTPS POST {action}──▶  API function (functions/api)
  ES modules, HU/EN                        │
  drives research runs step by step        ├── store.mjs ──▶ Object storage (JSON documents, private prefix data/)
                                           ├── site-scan.mjs ──▶ organization's official website (public pages only)
                                           └── search.mjs ──▶ AI proxy → Gemini + Google Search grounding
```

* **Frontend**: static files, no framework or build step. History-API routing, one module per screen.
* **Backend**: one stateless HTTP function with action dispatch. No third-party npm packages; the only
  library is the AWS S3 SDK that the runtime provides.
* **Storage**: JSON documents in object storage (chosen to avoid a fixed database cost in Phase 1).
  All storage access goes through `lib/store.mjs`; `docs/schema.sql` is the relational equivalent.
  `STORAGE_BACKEND=openkbs` preserves the current deployment, `s3` selects an explicitly configured
  S3-compatible endpoint, `sqlite` selects the opt-in Windows pilot backend, and `memory` is for synthetic tests. All modes share ETag conditional writes,
  create-only writes and the same `data/` key layout.
* **Portable server**: `functions/api/server.mjs` adapts the same Lambda handler to Node's built-in HTTP
  server. It preserves API parity without requiring OpenKBS Lambda hosting. Independent S3 and direct
  Gemini implementations remain future phases; local mock mode uses in-memory storage and a deterministic
  mock provider.
* **Search providers**: `SEARCH_PROVIDER=openkbs` preserves the current OpenKBS discovery path;
  `tavily` executes engine-generated public-web queries and returns source references only; `mock` is for
  tests. `AI_PROVIDER` remains independent and controls analysis/validation/synthesis.
* **Durable jobs**: `lib/jobs.mjs` stores queued/running/retryable job state under `data/jobs/`. Job
  creation is idempotent, claims use ETags and leases, and cancellation/retry state is durable. A worker
  process can execute jobs in a later operational step; no browser lock is authoritative.
* **AI providers**: `lib/provider.mjs` selects OpenKBS by default, mock mode for tests, or the direct
  Gemini adapter when `AI_PROVIDER=gemini`. Providers return suggestions only; retrieval, identity matching,
  quote verification, admission/quarantine and human review remain outside the provider.

## Windows local SQLite pilot

`functions/api/lib/sqlite-store.mjs` is a standalone, opt-in storage foundation for local Windows
validation. It uses Node.js `node:sqlite`, SQLite WAL mode, `synchronous=FULL`, a busy timeout and
version tokens (`"sqlite-vN"`) equivalent to the S3 ETag contract. It is not selected automatically,
does not migrate OpenKBS/S3 data and is not yet wired into normal research execution. The database must
be outside the repository and static frontend directories. Worker safety and transactional quota/job
integration remain Phase 9B/2B work.

## Research workflow

A research run is a list of steps. The browser calls `runStep` repeatedly; each call executes exactly
one step and saves the result, so a run shows live progress, survives timeouts and can be resumed or
a single failed step retried.

1. **Official website observation** (`site-scan.mjs`), deterministic, no AI:
   reads robots.txt, fetches the homepage and at most 5 relevant same-site pages (privacy, accessibility,
   careers, e-services) sequentially with a delay; detects technologies from publicly served code and
   headers; records linked subdomains, app-store listings, communication channels. Verbatim excerpts.
2. **One step per capability category** (`search.mjs`): a Gemini model with Google Search grounding
   generates organization-specific queries (EN + local language) and returns findings in a strict line
   format. **Sources are attached from the search engine's grounding metadata, never from URLs the model
   writes.** A finding without grounding support is downgraded to `ai_inference` and flagged `unsupported`.
3. **Consolidation**: deduplication (same category, word-overlap ≥ 0.7, sources merged), possibly-outdated
   flags (configurable age), AI conflict detection, neutral AI summary and AI-suggested development
   opportunities (both labelled AI-generated).

Provenance: every source records URL, title, publisher, publication date (when available), retrieval
timestamp, collection method and a rule-based reliability tier (official / institutional / third party).

## Research workflow 1.1 (current)

Steps: `site` → per category `disc:<cat>` then `ana:<cat>` → `consolidate` → seal.

1. **Official website observation** (no AI) builds the organization identity (name, legal name from
   public pages, domains, name variants) and the deterministic **query plan** (official-site, public-web and
   source-type queries per category).
2. **Discovery** (`disc:`): `gemini-3-flash-preview` with Google Search runs the planned queries and returns
   **links only**. The engine resolves the links, selects at most 2 per host, and retrieves each page itself
   (`fetcher.mjs`, robots.txt respected, no login/paywall/CAPTCHA). `discovery.mjs` classifies the source type
   and matches the organization identity (confirmed / probable / ambiguous / mismatch).
3. **Analysis** (`ana:`): `gemini-3.1-flash-lite-preview` extracts statements with verbatim quotes from the
   retrieved passages only. The system checks each quote verbatim (`validate.mjs`); an AI-assisted semantic
   check (labelled, never a verification) judges support; rules (`quality.mjs`) set nature, stage, date,
   scope, regulatory flags. `admit()` decides evidence / quarantine / hypothesis.
4. **Consolidation**: duplicates and contradictions → quarantine; neutral AI summary over admitted evidence;
   coverage per category; deterministic gaps; then the run is **sealed** (hash + snapshot).
5. **Human review** (`review.mjs`, the only writer of `review.*`): four independent layers with justification,
   quarantine release, reclassification and source identity review.

A per-run credit limit (`maxCreditsPerRun`) is enforced before every AI call; steps that would exceed it are
skipped and reported as coverage limitations.

## Design rules enforced in code

* Verification status starts as `unverified`; only `admin` and `reviewer` roles can change it.
  The AI has no code path that sets `verified`.
* Verification, reliability tier and evidence type are separate fields.
* An "observed fact" supported only by the organization's own pages becomes an "organizational claim".
* No maturity scores or rankings. Categories without evidence are shown as **Not publicly observable**;
  categories with only weak/AI evidence or a failed step as **Further assessment required**.
* Passive research only: no port scans, path probing, credential use, CAPTCHA or paywall bypass;
  private-network URLs are refused.
* Audit trail: research start/steps/retries, evidence reviews, exports, settings and user changes.

## Roles

| Role | Read | Register org / run research | Review findings | Export | Administer |
|---|---|---|---|---|---|
| Platform Administrator | ✓ | ✓ | ✓ | ✓ | ✓ |
| Research Analyst | ✓ | ✓ | | ✓ | |
| Evidence Reviewer | ✓ | | ✓ | ✓ | |
| Organization Representative | own orgs only | | | | |

## Phase roadmap (prepared, not implemented)

* **Longitudinal tracking**: the data model is prepared (see `LONGITUDINAL.md`); no comparison or scheduled monitoring is implemented.
* **Phase 2**: scheduled re-research and change detection (diff runs by normalized finding + source URL),
  multi-source orchestration (public registers, procurement and funding databases as dedicated steps),
  richer review workflow (assignment, second review).
* **Phase 3**: authorized internal assessment. `settings.internalAssessment.enabled` is fixed to `false`
  and the `internalAssessment` action refuses. Evidence carries `origin: public|internal` so internal
  evidence stays distinguishable. Connectors must use OAuth/read-only least-privilege scopes with
  per-organization authorization records, never passwords in forms.
* **Phase 4**: PROTEUS integration via `integrationInfo` + JSON export with configurable field mapping.
