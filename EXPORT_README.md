# PROTEUS 2035 – Pillar 2 Digital Intelligence & Evidence Discovery Engine – source export

- Version: git commit `9cb89662dedf5f86bd2b3c4f2d9cffe464e5e20c` (2026-12-21), methodology `pillar2-discovery/1.2`
  (run schema `proteus-pillar2/1.1`). This is the latest committed and deployed version.
- Automated tests: 46 (`cd functions/api && npm test`, Node.js test runner, synthetic data, no network).
  All passed before deployment; they were not re-run for this export.
- Created: 2026-12-21T15:02Z

## Included approved fixes (methodology 1.2)
- **A** – "Retry step" hidden on sealed runs; HU/EN notice that the run is immutable (`site/js/views/run.js`, locales).
- **B** – search attempt limit 75 s, exactly one automatic retry after a timeout, every attempt recorded
  (`functions/api/lib/search.mjs`, `engine.mjs`). Function timeout 240 s.
- **C** – unrelated marketplace product/search listings excluded before retrieval, URL + reason recorded;
  app stores, official pages, store/seller pages and listings naming the organization are kept
  (`functions/api/lib/discovery.mjs` `marketplaceExclusion`).
- Details: `docs/DATA_MODEL.md` → "Methodology 1.2".

## Contents
| Item | Location |
|---|---|
| Backend API (Node.js 24, no npm dependencies) | `functions/api/index.mjs`, `functions/api/lib/*.mjs` |
| Research / evidence processing | `lib/discovery.mjs`, `engine.mjs`, `site-scan.mjs`, `fetcher.mjs`, `search.mjs`, `quality.mjs`, `validate.mjs`, `review.mjs`, `profile.mjs` |
| Frontend (static SPA, vanilla JS) | `site/` |
| HU / EN translations | `site/js/locales/hu.js`, `site/js/locales/en.js` |
| Data model, SQL schema, versioning notes | `docs/DATA_MODEL.md`, `docs/schema.sql`, `docs/LONGITUDINAL.md` |
| API documentation | `docs/API.md`, `docs/INTEGRATION.md` |
| Architecture / deployment | `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `README.md` |
| Automated tests (46) | `functions/api/test/*.test.mjs` |
| Configuration templates | `.env.example`, `openkbs.json` (OpenKBS deployment descriptor; timeout 240 s), `site/js/config.js` (API URL) |
| Dependencies | `functions/api/package.json` / `package-lock.json` – no runtime dependencies; Node.js ≥ 22 (deployed on 24) |

## Not included (intentionally)
- Secrets: no passwords, API keys, access tokens or `.env` files. Use `.env.example`.
- Research data and user records (runs, evidence, reviews, audit log, users) – they live in cloud storage.
- Uncommitted / unfinished development files.
- `.git` history, `node_modules`, and OpenKBS platform / AI-assistant instruction files (`.claude/`).

## Push to your own GitHub repository
```bash
unzip proteus2035-pillar2-9cb8966.zip && cd proteus2035-pillar2-9cb8966
git init -b main && git add . && git commit -m "Import PROTEUS 2035 Pillar 2 (9cb8966, methodology 1.2)"
git remote add origin https://github.com/<you>/<repo>.git   # create it empty + private first
git push -u origin main
```

## Integrity
`SHA256SUMS` lists a checksum for every file: `sha256sum -c SHA256SUMS`.
