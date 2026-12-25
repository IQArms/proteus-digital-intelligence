# Windows local pilot runbook

This runbook describes the opt-in local foundation. It does not activate real
Gemini, Tavily, OpenKBS or SharePoint operations.

## Prerequisites

- Windows 10/11
- Node.js 26.x (the adapter uses `node:sqlite`)
- A private local data directory outside the repository and `site/`
- No production credentials in tracked files

## Storage configuration

### Windows DPAPI credentials

The local pilot includes two explicit PowerShell helpers:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap-local-secrets.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\start-local-api.ps1
```

The bootstrap creates independent 256-bit tokens and stores only
DPAPI-CurrentUser encrypted blobs under `%LOCALAPPDATA%\PROTEUS\secrets`.
It refuses to overwrite an existing secret set. The launcher decrypts only in
memory and passes the values to the child Node process environment, never as
command arguments. Same-user processes can still inspect a child environment;
DPAPI is user-bound protection, not a process isolation boundary.

Do not copy the encrypted blobs to another Windows user or machine. Credential
rotation requires stopping the API, backing up the encrypted directory, moving
the old blobs to a separately protected recovery location, and explicitly
running the bootstrap again. The database and its WAL/SHM files require a
SQLite-aware backup; encrypted credential blobs alone are not a full pilot
backup.

The normal backend remains unchanged unless both values are explicitly set:

```powershell
$env:STORAGE_BACKEND = 'sqlite'
$env:SQLITE_DB_PATH = 'C:\Users\<user>\AppData\Local\PROTEUS\pilot.sqlite'
```

The path must be absolute and private. Do not place the database in the Git
repository, frontend public directory or a synchronised shared folder.

The adapter uses SQLite WAL journaling, `synchronous=FULL`, a busy timeout and
version tokens equivalent to S3 ETags (`"sqlite-vN"`). It is opt-in and does
not migrate OpenKBS/S3 records.

## API and worker

The local API binds to `127.0.0.1` by default:

```powershell
cd functions/api
npm run start:server
```

The worker is a separate process. For duplicate-worker protection, set a lock
path outside the repository before starting it:

```powershell
$env:WORKER_LOCK_PATH = 'C:\Users\<user>\AppData\Local\PROTEUS\worker.lock'
npm run start:worker
```

Only one process may hold the lock. Stop with Ctrl+C. Windows process
termination can prevent cleanup handlers from running; verify the process has
exited before starting another worker. Never delete a lock while another
worker is active.

## Provider and cost controls

Provider calls are disabled for the storage foundation. A later pilot must set
both providers explicitly:

```powershell
$env:AI_PROVIDER = 'gemini'       # openkbs, gemini or mock
$env:SEARCH_PROVIDER = 'tavily'  # openkbs, tavily or mock
```

In local pilot mode, missing or unknown provider values fail closed. Tavily is
used only for discovery; Gemini is used only for analysis, semantic validation
and synthesis. Gemini Google Search grounding is not part of this routing.
There is no automatic OpenKBS fallback, provider switching or model switching
after a provider error. Quota errors pause durable jobs and resume them without
changing the configured providers. Application limits do not guarantee zero
provider billing.

## Backup and restore

Use the SQLite-aware backup helper in `functions/api/lib/sqlite-backup.mjs`.
Do not copy an active database file or WAL files with ordinary file-copy
commands. Validate the backup with `PRAGMA integrity_check` and retain its
SHA-256 checksum in a separate backup location. Restore to a new path first;
never overwrite the active database automatically.

## Recovery and limitations

SQLite persistence survives process restart and uses conditional versioned
writes. The current phase does not yet integrate the full worker lifecycle,
transactional quota reservation, graceful in-flight shutdown or local API
operator authentication. Those are Phase 9B/2B prerequisites.

## Pilot safety controls

The local server can require an operator token when
`LOCAL_API_AUTH_REQUIRED=true` and `LOCAL_OPERATOR_TOKEN` is supplied through
the process environment. The preferred header is
`X-Local-Operator-Token`; the legacy Authorization-header form remains
accepted when no separate admin Authorization header is needed. The operator
token must never be placed in a URL or logged. Requests are restricted to
localhost origins, JSON content types and bounded per-client rate limits.
Sensitive actions have a stricter limit and return HTTP 429 with
`Retry-After`.

For a SQLite-only local API, set `STORAGE_BACKEND=sqlite`, `SQLITE_DB_PATH` and
the same synthetic operator value as `ADMIN_ACCESS_KEY` for the isolated test
process. Never reuse a production administrator key in a local pilot.

The worker uses `withLeaseWatchdog()` to renew the durable job lease during a
long operation. Renewal is conditional on the current lease ID and owner; a
lost lease prevents the watchdog-wrapped operation from being accepted. This
does not provide exactly-once provider execution, so uncertain provider
outcomes remain conservative.

These controls are tested locally with synthetic data only. They do not prove
zero provider billing, production authentication readiness or safe public
exposure. Keep the server bound to `127.0.0.1` and do not create tunnels.

## Single-category pilot

`runStart` and `jobCreate` accept `pilot: true` with exactly one existing
category ID, for example `{"pilot":true,"categories":["data_governance"]}`.
Unknown, duplicate, empty, disabled, or multi-category pilot selections are
rejected. Requests without `categories` retain the configured full scope.

Pilot runs persist the selected, executed and unexecuted categories and their
partial status in the run record. Restart, resume, quota waiting and lease
takeover do not expand a pilot. At most one Tavily and three Gemini requests
are durably reserved before an external request; uncertain outcomes consume
the reservation and are not automatically replayed. This is a fail-closed
budget, not an exactly-once provider-delivery guarantee. Live execution still
requires explicit approval.
