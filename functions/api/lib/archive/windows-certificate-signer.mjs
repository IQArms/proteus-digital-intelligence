import { spawn } from 'node:child_process';

const SCRIPT = `$ErrorActionPreference = 'Stop'
$inputObject = [Console]::In.ReadToEnd() | ConvertFrom-Json
$cert = Get-ChildItem "Cert:\\CurrentUser\\My\\$($inputObject.thumbprint)" -ErrorAction Stop
if (-not $cert.HasPrivateKey) { throw 'Certificate has no private key.' }
$data = [Convert]::FromBase64String($inputObject.data)
$signature = $cert.PrivateKey.SignData($data, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
[Convert]::ToBase64String($signature)
`;

export function createWindowsCertificateSigner({
  thumbprint,
  powershell = process.platform === 'win32' ? 'pwsh' : undefined,
  timeoutMs = 10_000,
} = {}) {
  if (typeof thumbprint !== 'string' || !thumbprint.trim()) throw new TypeError('Certificate thumbprint is required.');
  if (!powershell) throw new Error('Windows certificate-store signing requires PowerShell on Windows.');
  const normalized = thumbprint.replace(/\s+/g, '').toUpperCase();
  return (data) => new Promise((resolve, reject) => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Certificate signing timed out.')); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`Certificate signing failed (${code}): ${stderr.trim() || 'unknown error'}`));
      try { resolve(Buffer.from(stdout.trim(), 'base64')); } catch { reject(new Error('Certificate signer returned invalid output.')); }
    });
    child.stdin.end(JSON.stringify({ thumbprint: normalized, data: Buffer.from(data).toString('base64') }));
  });
}
