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
# Concurrency conflicts

Conditional write conflicts return HTTP 409 with an error code of `CONCURRENT_MODIFICATION`. The response does not expose ETags, storage paths, or credentials. Review conflicts instruct the operator to reload the latest record; research-step conflicts instruct the operator that another request is processing the step. Human review decisions are never automatically overwritten.
