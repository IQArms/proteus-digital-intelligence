# SharePoint research archive

The SharePoint adapter is a secondary archive for completed, sealed research
runs. It is not the transactional research store and is inactive unless the
adapter is explicitly constructed with `enabled: true`.

## Package

Each package is stored below:

`<root>/<organizationId>/<researchRunId>/proteus-pillar2_sharepoint-archive_1/`

It contains deterministic JSON files:

- `research-run.json`
- `sources.json`
- `evidence.json`
- `hypotheses.json`
- `reviews.json`
- `audit.json`
- `manifest.json`

The manifest records the archive identity, organization and run identifiers,
sealing time, methodology version, file inventory and SHA-256 checksums.
`passages` are intentionally excluded because they are internal page-text
processing copies and are not part of the public research export.

The inventory contains exactly the six data files listed above, excluding
`manifest.json`. Object keys and file order are serialized recursively in
deterministic UTF-8 JSON. Each inventory entry contains the exact byte length
and SHA-256 checksum of the uploaded content. An empty, incomplete or malformed
inventory is rejected before upload and is never treated as an idempotent match.

## Safety protocol

Only sealed `completed` or `completed_with_limitations` runs are accepted.
Organization mismatch, incomplete provenance and unsealed runs are rejected.

Supporting files are uploaded and read back first. The manifest is uploaded
last. SharePoint and the research store do not provide a distributed
transaction; partial uploads remain recoverable and must be reconciled. A
conflicting existing object is reported and is never silently overwritten.
Read-back validates every data-file checksum and byte length. An existing
manifest returns `already_archived` only when its identity and complete
inventory match; valid differences return `conflict`. A malformed existing
manifest also returns a controlled conflict and is never repaired or
overwritten automatically.

## Graph configuration

The adapter expects server-side configuration only:

- `SHAREPOINT_ARCHIVE_ENABLED`
- `ENTRA_TENANT_ID`
- `ENTRA_CLIENT_ID`
- `ENTRA_CLIENT_SECRET` or certificate configuration
- `SHAREPOINT_ARCHIVE_SITE_ID`
- `SHAREPOINT_ARCHIVE_DRIVE_ID`
- `SHAREPOINT_ARCHIVE_ROOT`
- `SHAREPOINT_ARCHIVE_TARGET_VERIFIED`

### Entra token provider

`functions/api/lib/archive/entra-token-provider.mjs` implements the OAuth 2.0
client-credentials flow against the tenant token endpoint, using the Graph
`.default` scope. It reads `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` and
`ENTRA_CLIENT_SECRET` from server-side configuration only. Access tokens are
cached in process memory, renewed before expiry, and concurrent acquisitions
are deduplicated. Tokens and secrets are never persisted in S3, SharePoint,
research records or logs.

Authentication failures are normalized without returning token-endpoint bodies.
Invalid credentials and permission failures are not retried; throttling,
temporary server failures and network failures use bounded retries only.

When enabled, configuration requires explicit tenant, client, site, drive and
archive-root values. The root rejects traversal and encoded traversal. The
`SHAREPOINT_ARCHIVE_TARGET_VERIFIED=true` gate is required because a drive ID
alone does not prove that the drive is the intended
`PROTEUS-DI-ARCHIVE-TEST` library on the `PROTEUS Partner CRM` site. There is
no default-drive discovery or fallback to another site or library.

The current Entra application uses `Sites.Selected` with a site-specific
`write` grant. It must not be changed to `Sites.ReadWrite.All` or
`Sites.FullControl.All`. The site grant is broader than a library-only grant,
so target validation remains mandatory.

The required Graph permission must be site-scoped where supported. Exact
permission selection and admin consent require tenant/account verification.

## Status

The provider and configuration have deterministic mocked tests only. No live
Graph validation and one controlled synthetic archive test were performed
against the dedicated test library. The Phase 8B/5 live test uploaded one
synthetic archive and verified its six data files, but its manifest inventory
was malformed because of the earlier serialization defect; the repeated
operation returned `conflict` instead of `already_archived`. That existing test
archive has not been repaired, deleted or overwritten and requires separate
future reconciliation. A new controlled live test requires explicit user
approval. The archive remains disabled by default, and this implementation is
not production-ready until the corrected behavior is live-validated and the
legacy test archive is handled separately.
