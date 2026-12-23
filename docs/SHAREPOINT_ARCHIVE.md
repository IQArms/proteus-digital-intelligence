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

## Safety protocol

Only sealed `completed` or `completed_with_limitations` runs are accepted.
Organization mismatch, incomplete provenance and unsealed runs are rejected.

Supporting files are uploaded and read back first. The manifest is uploaded
last. SharePoint and the research store do not provide a distributed
transaction; partial uploads remain recoverable and must be reconciled. A
conflicting existing object is reported and is never silently overwritten.

## Graph configuration

The adapter expects server-side configuration only:

- `SHAREPOINT_ARCHIVE_ENABLED`
- `ENTRA_TENANT_ID`
- `ENTRA_CLIENT_ID`
- `ENTRA_CLIENT_SECRET` or certificate configuration
- `SHAREPOINT_ARCHIVE_SITE_ID`
- `SHAREPOINT_ARCHIVE_DRIVE_ID`
- `SHAREPOINT_ARCHIVE_ROOT`

The current module receives a `tokenProvider` dependency so token acquisition
and renewal can later be supplied by an Entra application integration. It does
not use a permanently embedded token and does not create Entra applications.

The required Graph permission must be site-scoped where supported. Exact
permission selection and admin consent require tenant/account verification.

## Status

The adapter has deterministic mocked tests only. Real Graph behavior,
permissions, throttling, conditional conflict semantics and SharePoint
availability require a separate non-production integration validation.
