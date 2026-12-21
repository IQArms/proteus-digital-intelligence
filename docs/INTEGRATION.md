# Integration with the PROTEUS 2035 Ecosystem Platform

Pillar 2 is independent of the Pillar 1 self-assessment system and **never writes to it**. No
assumptions are made about the PROTEUS database structure; the link is a configurable mapping.

## Interfaces

1. **`integrationInfo` action**: schema version, capability categories (id, code, HU/EN label),
   enumerations (evidence types, verification statuses) and the current field mapping.
2. **JSON export** (`export`, `format: json`): one document per research run:
   `schemaVersion, exportedAt, exportedBy, fieldMapping, notice, organization, researchRun,
   capabilityMap, evidence[], sources[]`. Suitable for import, archiving or cross-pillar analysis.
3. **CSV export**: one row per evidence record with all required evidence fields (1.1: admission, quote, language,
   translation, checks, review layers, fingerprint); `csv_hypotheses` exports hypotheses separately.

## Identifiers

* `organization.id` (Pillar 2 id) and `organization.externalRef` (the PROTEUS Ecosystem Platform id,
  entered at registration). Consumers join on `externalRef` (mapped name: `fieldMapping.externalOrganizationId`).
* Evidence, source and run ids are stable and globally unique; use them as unified evidence references.

## Field mapping

Administrators edit `settings.integration.fieldMapping` (Settings → PROTEUS 2035 integration). It maps
PROTEUS-side concept names to Pillar 2 field names and travels with every JSON export, so the consumer
can translate without code changes. Default:

```json
{ "organizationId": "orgId", "externalOrganizationId": "externalRef",
  "capabilityCategory": "category", "verificationStatus": "verificationStatus" }
```

## Rules for consumers

* Treat only `verificationStatus = "verified"` as human-validated.
* 1.1 exports (`schemaVersion proteus-pillar2/1.1`) add `methodologyVersion, taxonomyVersion, previousRunId, sealed,
  integrity, hypotheses[]`. Only evidence with `admission.status = "evidence"` is an indicator; quarantined records and
  hypotheses are not evidence. Regulatory statements (`regulatory`) are never compliance verification.
* 1.0 exports remain available for historical runs; check `schemaVersion` before parsing.
* Do not interpret differences between runs as organizational change without the checks in `LONGITUDINAL.md`.
* Do not convert `capabilityMap.status` into scores; `not_publicly_observable` is not a negative result.
* Store Pillar 2 data alongside, never over, self-assessment answers.
