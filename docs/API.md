# HTTP API

Single endpoint. `POST <API_BASE>` with JSON body `{ "action": "<name>", ...params }`.
Header `Authorization: Bearer <token>` (except `health`). Errors: `{ "error": "message" }` with
HTTP 400 (bad input), 401 (no/invalid token), 403 (permission), 410 (not found), 500/503.

| Action | Params | Permission | Returns |
|---|---|---|---|
| `health` | – | none | `{ ok, adminConfigured }` |
| `me` | – | any | `{ user, roles }` |
| `settingsGet` | – | read | settings |
| `settingsSave` | `categories?, research?, integration?` | manage | settings |
| `usersList` / `userCreate` / `userDisable` | `name, role, orgIds?` / `id, disabled` | manage | users / `{user, token}` (token shown once) |
| `orgList` | – | read | organizations visible to the caller |
| `orgCreate` | `name, website, country?, sector?, orgType?, externalRef?` | create_org | organization (`existing: true` if the website is already registered) |
| `orgGet` | `orgId, runId?` | read | `{ org, runs, run, evidence, sources, hypotheses, legacy, capabilityMap }` (latest run if `runId` omitted) |
| `runStart` | `orgId, lang (hu\|en)` | run_research | run (returns the running run if one exists) |
| `runStep` | `orgId, runId` | run_research | run after executing the next step |
| `runRetryStep` | `orgId, runId, stepId` | run_research | run |
| `runGet` | `orgId, runId` | read | run |
| `evidenceReview` | 1.1: `orgId, runId, evidenceId, layer (sourceExists\|supportConfirmed\|natureConfirmed\|capabilityVerified), decision (confirmed\|rejected\|cleared), justification (≥10 chars)` and/or `comment` | review | evidence record |
| `evidenceReclassify` | `orgId, runId, evidenceId, category, justification` | review | evidence record |
| `quarantineRelease` | `orgId, runId, evidenceId, justification, revisedFinding?, supportingEvidenceIds?[]` | review | evidence record |
| `identityReview` | `orgId, runId, sourceId, decision (confirmed\|mismatch\|cleared), justification` | review | source |
| `export` | `orgId, runId?, format (json\|csv\|csv_hypotheses)` | export | `{ filename, mime, content }` |
| `auditList` | `orgId?` (omit for system log: manage) | read | audit events (newest first) |
| `integrationInfo` | – | read | schema version, categories, field mapping, enumerations |
| `internalAssessment` | – | – | always 403 until Phase 3 |

Example:

```bash
curl -s -X POST "$API_BASE" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"action":"export","orgId":"org_...","format":"json"}' | jq -r .content > export.json
```

Review actions apply only to sealed 1.1 runs: historical 1.0 runs and unfinished runs answer 409. `runRetryStep` on a sealed
or historical run answers 409. Every review action requires a justification and is written to the audit trail.

## Contract details

All requests are JSON objects with a required `action` string. Authentication is a Bearer access token,
except for `health`; tokens are resolved to a user before dispatch. Roles are `platform_admin`, `org_admin`,
`researcher`, and `reviewer`. Permissions are enforced server-side: `read` limits organization visibility,
`create_org` creates organizations, `run_research` starts or advances runs, `review` changes human review
fields, `export` reads exports, and `manage` changes users/settings or reads the system audit log.

Common success responses are JSON objects documented in the table above. A research run contains `id`,
`orgId`, `status` (`running|completed|failed`), `sealed`, `steps[]`, timestamps, methodology/configuration,
and usage metadata. Evidence records contain stable `id`, organization/run references, source/passages,
quote/provenance, classification/admission state, and separate human-review fields. Source records contain
stable identity, URL, retrieval metadata, provenance and identity-review state. Export responses contain
`filename`, `mime`, and `content`; JSON exports preserve schema version, organization/run identifiers,
evidence provenance, verification status and review decisions. CSV exports are derived views and do not
replace the canonical JSON records.

HTTP contract: `200` success; `400` malformed JSON or validation failure; `401` missing/invalid token;
`403` permission or organization-isolation failure; `409` stale conditional write, invalid lifecycle
transition or review conflict; `410` missing organization/run/evidence; `500` unexpected internal error;
`503` unavailable storage or research provider. Error bodies are `{ "error": "message" }` and never expose
stack traces, storage keys, ETags or provider credentials. Organization identifiers are always checked
against the authenticated user's organization scope before data access.

## AI provider boundary

The engine consumes the provider interface in `functions/api/lib/provider.mjs`: `discover`, `analyzePages`,
`semanticValidate`, `synthesize`, `health`, and `usage`. The default implementation is the existing OpenKBS
provider. Providers return AI suggestions only; quote verification, evidence admission/quarantine, audit
logging and human review remain in the existing engine/review code.

## Standalone HTTP adapter

`functions/api/server.mjs` adapts the same Lambda handler to Node's built-in `http` server. `POST` and
`OPTIONS` use the existing handler, preserving action names, authorization and error semantics. `GET
/health` reports only liveness; `GET /ready` reports only a boolean readiness state and never performs an
AI call or returns credentials.

The direct Gemini adapter is selected only with server-side `AI_PROVIDER=gemini`. It requires
`GEMINI_API_KEY`; optional model settings are `GEMINI_MODEL` and `GEMINI_VALIDATION_MODEL`. Grounding is
mandatory for discovery. Missing grounding, provider quota/rate limits, invalid credentials, timeouts and
malformed responses produce provider-unavailable errors; they do not create findings or bypass the
evidence pipeline.

Search discovery can be selected independently with server-side `SEARCH_PROVIDER=openkbs|tavily|mock`.
The Tavily provider returns normalized search references and usage metadata only. It never writes evidence,
changes query scope, or bypasses retrieval, identity matching, quote verification, quarantine or human
review. `TAVILY_API_KEY` is never returned to clients.

## Asynchronous jobs

The standalone service exposes `jobCreate`, `jobGet`, `jobCancel`, and `jobRetry` actions. They correspond
to job creation, status retrieval, cancellation and bounded retry. Job creation is authenticated,
organization-scoped, create-only and idempotent by `idempotencyKey`; it returns immediately without
executing research. Workers claim queued jobs with an ETag-protected lease and persist progress. A job
lease expires and may be taken over atomically; stale workers cannot update the job. Cancellation preserves
completed research data and prevents future completion. Multi-object storage operations remain non-atomic.
# Concurrency conflicts

Conditional write conflicts return HTTP 409 with an error code of `CONCURRENT_MODIFICATION`. The response does not expose ETags, storage paths, or credentials. Review conflicts instruct the operator to reload the latest record; research-step conflicts instruct the operator that another request is processing the step. Human review decisions are never automatically overwritten.
