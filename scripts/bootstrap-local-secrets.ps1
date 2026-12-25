[CmdletBinding()]
param([string]$SecretDirectory = (Join-Path $env:LOCALAPPDATA 'PROTEUS\secrets'))
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -and $env:OS -ne 'Windows_NT') { throw 'Windows DPAPI is required.' }
$resolved = [IO.Path]::GetFullPath($SecretDirectory)
if ((Test-Path -LiteralPath $resolved) -and (Get-ChildItem -LiteralPath $resolved -Force | Measure-Object).Count -gt 0) { throw 'Encrypted local secrets already exist; refusing to overwrite.' }
New-Item -ItemType Directory -Force -Path $resolved | Out-Null
$acl = Get-Acl -LiteralPath $resolved
$acl.SetAccessRuleProtection($true, $false)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($env:USERNAME,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.AddAccessRule($rule); Set-Acl -LiteralPath $resolved -AclObject $acl
function New-Token {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  [Convert]::ToBase64String($bytes)
}
function Save-Protected([string]$name, [string]$value) {
  $secure = ConvertTo-SecureString -String $value -AsPlainText -Force
  $blob = ConvertFrom-SecureString -SecureString $secure
  $target = Join-Path $resolved $name
  $tmp = "$target.$([Guid]::NewGuid().ToString('N')).tmp"
  [IO.File]::WriteAllText($tmp, $blob, [Text.Encoding]::UTF8)
  Move-Item -LiteralPath $tmp -Destination $target -Force
  $fileAcl = Get-Acl -LiteralPath $target; $fileAcl.SetAccessRuleProtection($true, $false); $fileAcl.AddAccessRule($rule); Set-Acl -LiteralPath $target -AclObject $fileAcl
}
$admin = New-Token; $operator = New-Token
if ($admin -eq $operator) { throw 'Independent token generation failed.' }
Save-Protected 'ADMIN_ACCESS_KEY.dpapi' $admin
Save-Protected 'LOCAL_OPERATOR_TOKEN.dpapi' $operator
Write-Output 'Local DPAPI secrets created for the current Windows user.'
