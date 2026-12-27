# PROTEUS 2035 - controlled local Windows worker launcher
# Default: read-only preflight. -Diagnostic: safe runtime snapshot. -Start: live worker.
[CmdletBinding()]
param(
    [switch]$Diagnostic,
    [switch]$Start
)

$ErrorActionPreference = 'Stop'
if ($Diagnostic -and $Start) { throw 'Choose either -Diagnostic or -Start.' }

$apiDir = 'F:\github\Proteus\proteus2035-pillar2\functions\api'
if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is missing.' }
$dbPath = Join-Path $env:LOCALAPPDATA 'PROTEUS\pilot.sqlite'
$lockPath = Join-Path $env:LOCALAPPDATA 'PROTEUS\worker.lock'

if (-not (Test-Path -LiteralPath $apiDir -PathType Container)) { throw "API directory not found: $apiDir" }
if (-not (Test-Path -LiteralPath (Join-Path $apiDir 'worker.mjs') -PathType Leaf)) { throw 'worker.mjs not found.' }
if (-not (Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw "SQLite database not found: $dbPath" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'node is not available.' }
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'npm.cmd is not available.' }
foreach ($name in @('TAVILY_API_KEY', 'GEMINI_API_KEY')) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, 'Process'))) {
        throw "$name is missing in this PowerShell process. No provider call made."
    }
}
if (Test-Path -LiteralPath $lockPath) { throw "Worker lock exists; do not delete automatically: $lockPath" }

$running = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -match '(^|[\\/\s])worker\.mjs(\s|$|\x22)' })
if ($running.Count -gt 0) { throw 'A worker.mjs process is already running. No second worker will start.' }

Write-Host 'PREFLIGHT OK: API directory, SQLite file, provider key presence, lock and worker process checks.'
Write-Host 'No provider request or SQLite write performed by preflight.'
if (-not ($Start -or $Diagnostic)) {
    Write-Host 'No worker started. Use -Diagnostic for offline runtime snapshot or -Start for live worker.'
    return
}

# Child process inherits these settings; the caller shell is restored on exit.
$settings = @{
    STORAGE_BACKEND = 'sqlite'
    SQLITE_DB_PATH = $dbPath
    AI_PROVIDER = 'gemini'
    SEARCH_PROVIDER = 'tavily'
    GEMINI_MODEL = 'gemini-3.5-flash-lite'
    TAVILY_SEARCH_DEPTH = 'basic'
    TAVILY_MAX_SEARCHES_PER_RUN = '1'
    TAVILY_MONTHLY_CREDIT_LIMIT = '1000'
    TAVILY_TIMEOUT_MS = '15000'
    NODE_USE_SYSTEM_CA = '1'
    WORKER_LOCK_PATH = $lockPath
    SHAREPOINT_ARCHIVE_ENABLED = 'false'
    SHAREPOINT_ARCHIVE_TARGET_VERIFIED = 'false'
    PROTEUS_RUNTIME_DIAGNOSTIC = $(if ($Diagnostic) { 'true' } else { $null })
}
$previous = @{}
foreach ($name in $settings.Keys) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$oldLocation = Get-Location
try {
    foreach ($name in $settings.Keys) {
        [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
    }
    Set-Location -LiteralPath $apiDir
    if ($Diagnostic) {
        Write-Host 'Running offline runtime diagnostic (no worker processing).'
        & node worker.mjs
    } else {
        Write-Warning 'LIVE WORKER: existing queued jobs may trigger Tavily/Gemini requests and consume credits.'
        Write-Host 'Starting one worker. Press Ctrl+C to stop it.'
        & npm.cmd run start:worker
    }
    if ($LASTEXITCODE -ne 0) { throw "Worker process exited with code $LASTEXITCODE" }
} finally {
    Set-Location $oldLocation
    foreach ($name in $settings.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
}
