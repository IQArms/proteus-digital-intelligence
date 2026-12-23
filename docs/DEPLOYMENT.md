# Deployment & portability

## Current deployment (OpenKBS)

```bash
openkbs deploy            # storage (declared in openkbs.json)
openkbs fn deploy api     # backend; reads functions/api/.env
openkbs site deploy       # frontend from ./site
```

After the first function deploy, put the printed function URL into `site/js/config.js` (`API_BASE`).
The frontend calls the function URL directly (not via the CDN path) because a research step can take
up to ~150 s, more than the CDN origin timeout.

## Standalone Vercel frontend

Set the Vercel project **Root Directory** to the repository root and use the committed `vercel.json`.
It serves the static `site/` directory and rewrites SPA routes to `site/index.html`. Configure the
provider-specific public API URL in the separately replaceable `site/config.js`:
`PROTEUS_CONFIG.API_BASE`. This file can be changed independently of the frontend bundle, so replacing
OpenKBS with another compatible backend does not require rebuilding the frontend. The value is an
endpoint, not a credential; bearer tokens remain in browser `sessionStorage` and administrator/API
secrets must never be placed in frontend files or Vercel client environment variables. Configure the
matching Vercel origin in the backend CORS allowlist (`CORS_ORIGINS` for the current API).

For a backend replacement, preserve the documented action names, JSON request/response shapes, HTTP
status semantics, Bearer authentication, organization authorization, and review/audit invariants in
`docs/API.md`. Implement the adapter behind the same endpoint contract; do not move provider keys into
the browser. Validate the replacement against the existing synthetic test suite before switching the
`site/config.js` endpoint.

## Environment variables

| Variable | Source | Purpose |
|---|---|---|
| `ADMIN_ACCESS_KEY` | `functions/api/.env` (secret, never committed) | Bootstrap Platform Administrator token |
| `STORAGE_BUCKET` | injected by OpenKBS | S3 bucket for JSON documents |
| `OPENKBS_API_KEY` | injected by OpenKBS | Auth for the AI proxy |
| `CORS_ORIGINS` | `functions/api/.env` (comma-separated) | Browser origins allowed to call the API; required for browser access |
| `AWS_REGION` | Lambda runtime | S3 client region |

### Standalone Node.js server

Run locally with `cd functions/api && npm run start:server`. `PORT` defaults to `8787`, `HOST` to
`127.0.0.1`, `AI_PROVIDER` to `openkbs`, and `STORAGE_BACKEND=memory` enables synthetic local tests.
Production still requires `ADMIN_ACCESS_KEY`, `OPENKBS_API_KEY`, `STORAGE_BUCKET` and `AWS_REGION` as
applicable. Readiness fails when required storage or OpenKBS provider configuration is missing. Mock mode
requires no credentials and must not be used for production data.

### Windows SQLite pilot foundation

`functions/api/lib/sqlite-store.mjs` provides an opt-in local SQLite backend for Windows validation.
It is not selected automatically and is not yet wired into normal research execution. A future pilot
must use `STORAGE_BACKEND=sqlite` with an absolute `SQLITE_DB_PATH` outside the repository and `site/`
directories. The adapter uses WAL, `synchronous=FULL`, transactions and `sqlite-vN` version tokens.
Use a SQLite-aware backup procedure; copying a live database file is not a sufficient backup.

The adapter delegates all API requests to `index.mjs`; it does not duplicate business logic. `GET /health`
is liveness and `GET /ready` is a non-invasive configuration check. No health check performs an AI call.

### Direct Gemini provider

Set `AI_PROVIDER=gemini`, `GEMINI_API_KEY` and optionally `GEMINI_MODEL` and
`GEMINI_VALIDATION_MODEL`. The key is server-only and must never be placed in `site/` or logged. The
provider uses Gemini's official `generateContent` API and grounding tool for public-web discovery. A
response without grounding metadata is treated as `search_unavailable`; generated text is never accepted
as a source URL. Provider errors such as invalid key, quota exhaustion, timeout, malformed response and
service unavailability stop the current step without fabricating findings. Gemini usage metadata is
reported when supplied; OpenKBS credit calculations are not reused and unknown prices are not invented.

Function settings: Node.js 24, 512 MB, timeout 240 s (a discovery step may make 2 search attempts of up to 75 s each and then retrieves several pages; `STEP_LOCK_MS` in engine.mjs must stay above it). Deploy: `openkbs fn deploy api -t 240 -m 512`.

## Dependency inventory

* Backend: Node.js ≥ 20 built-ins (`fetch`, `crypto`) and `@aws-sdk/client-s3` (provided by the Lambda
  runtime; add it to `package.json` when self-hosting). No other packages.
* Frontend: none. Fonts from Google Fonts (IBM Plex, open licence), which can be self-hosted.
* External services: Google Gemini API with Google Search grounding (through the OpenKBS AI proxy).
* Tests (78, incl. security and research-lifecycle concurrency coverage): `cd functions/api && npm test` (Node test runner, in-memory store `STORE_BACKEND=memory`, synthetic data, no network).

`CORS_ORIGINS` must contain the exact site origin(s), comma-separated (for example,
`https://example.openkbs.app,https://app.example.com`). Do not use `*` in production.

## OpenKBS-specific functionality

| What | Where | Replacement when self-hosting |
|---|---|---|
| AI proxy `proxy.openkbs.com` + `OPENKBS_API_KEY` | `lib/search.mjs` (`PROXY`, `gemini()`, `prices()`) | Call `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key=GOOGLE_API_KEY` with the same request body; credit estimation becomes your own price table |
| Lambda function URL event format | `index.mjs` `handler` | Wrap `handler` in a 10-line Express/Fastify adapter (map `req.body` → `event.body`, headers) or deploy to any AWS Lambda |
| S3 bucket via `STORAGE_BUCKET` | `lib/store.mjs` | Any S3-compatible store (AWS S3, MinIO, Ceph): set endpoint/credentials in `S3Client`; or swap `store.mjs` for a PostgreSQL implementation using `docs/schema.sql` |
| Static hosting + CDN | `site/` | Any static web server with SPA fallback to `/index.html` |

## Data export

* Per research run: JSON (complete) and CSV (evidence) from the Report screen or the `export` action.
* Whole dataset: copy the `data/` prefix of the bucket (`openkbs storage download` per key, or any S3
  tool when self-hosted). Every file is plain JSON described in `DATA_MODEL.md`.
## Storage concurrency

The OpenKBS S3-compatible store must support `If-Match` and `If-None-Match: *`. Configure no additional database. Conditional writes protect individual JSON objects; they do not create multi-object transactions. If a multi-object step fails after supporting data is written but before the run record is conditionally committed, the run remains incomplete and the retained objects require operator review or a documented recovery action. Never delete historical sealed data as an automatic recovery step.

`STORAGE_BACKEND` accepts `openkbs` (default), `s3`, or `memory`. Independent S3 mode requires
`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`; optional settings
are `S3_FORCE_PATH_STYLE` and `S3_SESSION_TOKEN`. Production S3 mode must also set
`S3_SUPPORTS_CONDITIONAL_WRITES=true` after verifying `If-Match` and `If-None-Match: *` behavior. The
service refuses an unconfigured or unverified backend instead of falling back to unconditional writes.

### Tavily search provider

Search and AI providers are independent. Set `SEARCH_PROVIDER=tavily` with server-only `TAVILY_API_KEY`;
optional settings are `TAVILY_SEARCH_DEPTH=basic`, `TAVILY_MONTHLY_CREDIT_LIMIT=1000` and
`TAVILY_MAX_SEARCHES_PER_RUN=30`. The adapter sends only engine-generated queries and returns normalized
URLs, titles, snippets and dates. It does not generate findings. Local counters are safety limits, not a
billing guarantee; never assume they prevent paid usage. Quota pause/resume is not yet a durable worker
feature, so quota exhaustion currently requires controlled retry or operator intervention.

### Durable jobs

Jobs are persisted in the configured storage backend and use create-only idempotency records plus ETag
leases. A future worker process should claim one job at a time, validate the lease before every state
change, persist progress after each research step, and recover expired leases after restart. The current
phase provides durable job state and API actions; it does not introduce a queue service or multi-object
transaction. Partial supporting-data writes therefore require the existing controlled recovery procedure.
