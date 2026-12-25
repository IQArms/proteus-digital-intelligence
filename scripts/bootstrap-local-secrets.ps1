[CmdletBinding()]
param([string]$SecretDirectory = (Join-Path $env:LOCALAPPDATA 'PROTEUS\secrets'))
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -and $env:OS -ne 'Windows_NT') { throw 'Windows DPAPI is required.' }
$resolved = [IO.Path]::GetFullPath($SecretDirectory)
if ((Test-Path -LiteralPath $resolved) -and (Get-ChildItem -LiteralPath $resolved -Force | Measure-Object).Count -gt 0) { throw 'Encrypted local secrets already exist; refusing to overwrite.' }
New-Item -ItemType Directory -Force -Path $resolved | Out-Null
& icacls.exe $resolved /inheritance:r /grant:r ("{0}:(OI)(CI)F" -f $env:USERNAME) | Out-Null
function New-Token {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  [Convert]::ToBase64String($bytes)
}
function Save-Protected([string]$name, [string]$value) {
  $secure = ConvertTo-SecureString -String $value -AsPlainText -Force
  $blob = ConvertFrom-SecureString -SecureString $secure
  $target = Join-Path $resolved $name
  $tmp = "$target.$([Guid]::NewGuid().ToString('N')).tmp"
  [IO.File]::WriteAllText($tmp, $blob, [Text.Encoding]::UTF8)
  Move-Item -LiteralPath $tmp -Destination $target -Force
  & icacls.exe $target /inheritance:r /grant:r ("{0}:F" -f $env:USERNAME) | Out-Null
}
$admin = New-Token; $operator = New-Token
if ($admin -eq $operator) { throw 'Independent token generation failed.' }
Save-Protected 'ADMIN_ACCESS_KEY.dpapi' $admin
Save-Protected 'LOCAL_OPERATOR_TOKEN.dpapi' $operator
Write-Output 'Local DPAPI secrets created for the current Windows user.'
