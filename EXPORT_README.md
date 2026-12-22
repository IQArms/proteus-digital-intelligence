# PROTEUS 2035 – Pillar 2 Digital Intelligence & Evidence Discovery Engine – source export

- Version: GitHub `IQArms/proteus-digital-intelligence`, branch `master`, commit `15169e6` plus the commit
  "Fix CSP compatibility and export metadata" (the commit that contains this file).
- Methodology `pillar2-discovery/1.2`, run schema `proteus-pillar2/1.1` (unchanged by this version).
- Automated tests: 78 (`cd functions/api && npm test`, Node.js test runner, in-memory store, synthetic data, no network).
  All 78 passed on 2026-12-22 with network access blocked and no API keys set.
- Not yet deployed: the deployed OpenKBS version is still `9cb8966` (methodology 1.2, 46 tests).

## Changes since the deployed version 9cb8966
- **Storage concurrency** – S3 conditional writes (`If-Match` / `If-None-Match: *`) via `getJsonWithEtag`, `writeJson`,
  `updateJson`; HTTP 412/409 is reported as `ConcurrentModificationError` (`CONCURRENT_MODIFICATION`). Used for the run
  lifecycle (`engine.mjs`), user records (`auth.mjs`) and the API (`index.mjs`). Stored JSON format is unchanged.
- **Fetch safety** – pages are only retrieved from public addresses: private, loopback, link-local and reserved IPv4/IPv6
  ranges are blocked after DNS resolution, redirects are limited to 5 and re-checked (`fetcher.mjs`).
- **CORS allow-list** – the API answers browsers only for origins listed in `CORS_ORIGINS` (no longer `*`).
- **Content-Security-Policy** (`site/index.html`) – `default-src 'self'`, `script-src 'self'`, `style-src 'self'`
  plus Google Fonts, `connect-src 'self' https:`, `frame-ancestors 'none'`.
- **CSP compatibility** – the frontend no longer renders `style="…"` attributes (blocked by `style-src 'self'`):
  114 static inline styles became utility classes (`.u-*` in `site/css/app.css`, one class per former declaration,
  `!important` so they keep the precedence an inline style had); the two dynamic widths (run progress bar,
  legacy capability-map bar) are rendered as `data-w` and applied through the CSSOM (`applyWidths` in `site/js/ui.js`).
  No `'unsafe-inline'` is needed. Computed styles were compared before/after on 18 pages in Hungarian and English
  (13,076 elements, 0 differences).

## Deployment prerequisite (new environment variable)
`CORS_ORIGINS` must list the site origin(s), comma-separated, e.g. `CORS_ORIGINS=https://<your-site>.cloudfront.net`.
Without it every browser request to the API is rejected by CORS. Set it in `functions/api/.env` (never committed).

| Variable | Source | Purpose |
|---|---|---|
| `ADMIN_ACCESS_KEY` | `functions/api/.env` (secret) | Bootstrap Platform Administrator token |
| `CORS_ORIGINS` | `functions/api/.env` | Allowed browser origins (comma-separated) |
| `STORAGE_BUCKET` | injected by OpenKBS | S3 bucket for JSON documents |
| `OPENKBS_API_KEY` | injected by OpenKBS | Auth for the AI proxy |
| `STORE_BACKEND` | optional, tests only | `memory` = in-memory store |
| `AWS_REGION` | Lambda runtime | S3 client region |

## Contents
| Item | Location |
|---|---|
| Backend API (Node.js 24, no npm dependencies) | `functions/api/index.mjs`, `functions/api/lib/*.mjs` |
| Research / evidence processing | `lib/discovery.mjs`, `engine.mjs`, `site-scan.mjs`, `fetcher.mjs`, `search.mjs`, `quality.mjs`, `validate.mjs`, `review.mjs`, `profile.mjs` |
| Storage (S3 / in-memory, conditional writes) | `lib/store.mjs` |
| Frontend (static SPA, vanilla JS) | `site/` |
| HU / EN translations | `site/js/locales/hu.js`, `site/js/locales/en.js` |
| Data model, SQL schema, versioning notes | `docs/DATA_MODEL.md`, `docs/schema.sql`, `docs/LONGITUDINAL.md` |
| API documentation | `docs/API.md`, `docs/INTEGRATION.md` |
| Architecture / deployment | `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `README.md` |
| Automated tests (78) | `functions/api/test/*.test.mjs` |
| Configuration | `openkbs.json` (OpenKBS deployment descriptor; timeout 240 s), `site/js/config.js` (API URL) |
| Dependencies | `functions/api/package.json` / `package-lock.json` – no runtime dependencies; Node.js ≥ 22 (deployed on 24) |

## Not included (intentionally)
- Secrets: no passwords, API keys, access tokens or `.env` files. There is no `.env.example` in the repository
  (`.gitignore` excludes dot-files); the variables are listed above and in `docs/DEPLOYMENT.md`.
- Research data and user records (runs, evidence, reviews, audit log, users) – they live in cloud storage.
- `.git` history, `node_modules`, and OpenKBS platform / AI-assistant instruction files (`.claude/`).

## Integrity
`SHA256SUMS` lists a checksum for every file except itself: `sha256sum -c SHA256SUMS`.
