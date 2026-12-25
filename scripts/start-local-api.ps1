[CmdletBinding()]
param([string]$SecretDirectory = '', [string]$ApiDirectory = '')
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -and $env:OS -ne 'Windows_NT') { throw 'Windows DPAPI is required.' }
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($SecretDirectory)) { $SecretDirectory = Join-Path $env:LOCALAPPDATA 'PROTEUS\secrets' }
if ([string]::IsNullOrWhiteSpace($ApiDirectory)) { $ApiDirectory = Join-Path $scriptRoot '..\functions\api' }
function Read-Protected([string]$name) {
  $path = Join-Path ([IO.Path]::GetFullPath($SecretDirectory)) $name
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing encrypted local secret: $name" }
  $secure = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path))
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
$admin = Read-Protected 'ADMIN_ACCESS_KEY.dpapi'
$operator = Read-Protected 'LOCAL_OPERATOR_TOKEN.dpapi'
if ($admin -eq $operator) { throw 'Admin and operator credentials must be distinct.' }
$psi = [Diagnostics.ProcessStartInfo]::new()
$psi.FileName = (Get-Command node.exe -ErrorAction Stop).Source
$psi.WorkingDirectory = [IO.Path]::GetFullPath($ApiDirectory)
$psi.UseShellExecute = $false
$psi.Arguments = "--input-type=module -e `"import('./server.mjs').then(({ startServer }) => startServer())`""
$psi.EnvironmentVariables['STORAGE_BACKEND'] = 'sqlite'
$psi.EnvironmentVariables['SQLITE_DB_PATH'] = (Join-Path $env:LOCALAPPDATA 'PROTEUS\pilot.sqlite')
$psi.EnvironmentVariables['ADMIN_ACCESS_KEY'] = $admin
$psi.EnvironmentVariables['LOCAL_OPERATOR_TOKEN'] = $operator
$psi.EnvironmentVariables['LOCAL_API_AUTH_REQUIRED'] = 'true'
$psi.EnvironmentVariables['HOST'] = '127.0.0.1'
$psi.EnvironmentVariables['PORT'] = '8787'
$process = [Diagnostics.Process]::Start($psi)
Remove-Variable admin,operator -ErrorAction SilentlyContinue
Write-Output ("Local API started with PID {0}; secrets were passed only to the child environment." -f $process.Id)
