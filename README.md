# PROTEUS 2035 · Digital Intelligence & Evidence Discovery Engine

Pillar 2 of the PROTEUS 2035 Ecosystem Platform: independent, evidence-based research into the
publicly observable digital capabilities of organizations. It does not replace or modify the
Pillar 1 self-assessment system; it is independently deployable and integrates through a
read-only API and structured exports.

**Status: Phase 1.1** (methodology `pillar2-discovery/1.1`): organization-wide public discovery with identity matching,
verbatim quote verification, evidence admission/quarantine/hypotheses, layered human review, sealed immutable runs.
Phase 1 MVP: Organization registration, real public research (official website observation +
search-grounded web research), evidence repository with provenance, capability map, human review,
report (print/PDF), JSON and CSV export, audit trail, HU/EN interface.

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, research workflow, design rules, phase roadmap |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Entities and fields, evidence semantics, storage layout |
| [docs/schema.sql](docs/schema.sql) | Equivalent PostgreSQL schema for migration |
| [docs/API.md](docs/API.md) | HTTP API reference |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Environment, deployment, OpenKBS dependencies, self-hosting |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | PROTEUS 2035 integration interface and field mapping |
| [docs/LONGITUDINAL.md](docs/LONGITUDINAL.md) | Digital evolution tracking: data model, comparison categories, governance (not implemented) |

## Standalone backend

```bash
cd functions/api
$env:STORAGE_BACKEND='memory'
$env:AI_PROVIDER='mock'
npm run start:server
```

This starts the portable Node.js adapter using synthetic in-memory storage and the mock AI provider.
It reuses the existing API handler and does not contact OpenKBS, S3, or external AI services.

For independent Gemini validation, configure the server environment with `AI_PROVIDER=gemini` and a
server-only `GEMINI_API_KEY`. Never put that key in frontend files. Gemini calls are not made by the test
suite; the provider tests use mocked responses.

Independent S3 mode uses `STORAGE_BACKEND=s3` plus server-only `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and verified `S3_SUPPORTS_CONDITIONAL_WRITES=true`. The
OpenKBS backend remains the default; no production data migration is performed by this repository.

Tavily discovery is separately configured with `SEARCH_PROVIDER=tavily`, `TAVILY_API_KEY` and
`TAVILY_SEARCH_DEPTH=basic`. Safety defaults are 1,000 monthly credits and 30 searches per run. These
local limits do not guarantee zero billing; real Tavily validation is still required.

```
functions/api/          Backend (Node.js 24, no npm dependencies)
  index.mjs             HTTP handler, action routing, permissions
  lib/store.mjs         JSON document store (S3) + audit trail
  lib/auth.mjs          Tokens and roles
  lib/categories.mjs    Default capability categories and settings
  lib/site-scan.mjs     Passive official-website observation (robots.txt-aware)
  lib/search.mjs        Gemini calls: discovery (links only), quoted extraction, semantic check, synthesis
  lib/discovery.mjs     Identity, query plan, source typing, identity matching, passages
  lib/fetcher.mjs       Page retrieval, robots.txt
  lib/urls.mjs          URL/HTML utilities, page dates and language
  lib/validate.mjs      Quote verification, stage/date rules, admission
  lib/quality.mjs       Incomplete/scope/regulatory/duplicate/contradiction rules
  lib/review.mjs        Human review layers (only writer of review fields)
  test/                 Node tests on synthetic data (npm test)
  lib/engine.mjs        Research run orchestration, provenance, dedup, flags
  lib/profile.mjs       Capability map, JSON/CSV export
site/                   Frontend (plain ES modules, no build step)
  js/locales/{en,hu}.js Translations
docs/                   Documentation
```
