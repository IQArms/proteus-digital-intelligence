import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bootstrap = await readFile(new URL('../../../scripts/bootstrap-local-secrets.ps1', import.meta.url), 'utf8');
const launcher = await readFile(new URL('../../../scripts/start-local-api.ps1', import.meta.url), 'utf8');

test('DPAPI bootstrap and launcher use current-user protection without plaintext files', () => {
  assert.match(bootstrap, /ConvertFrom-SecureString/);
  assert.match(bootstrap, /RandomNumberGenerator/);
  assert.match(bootstrap, /refusing to overwrite/i);
  assert.match(launcher, /ConvertTo-SecureString/);
  assert.match(launcher, /ADMIN_ACCESS_KEY/);
  assert.match(launcher, /LOCAL_OPERATOR_TOKEN/);
  assert.match(launcher, /UseShellExecute\s*=\s*\$false/);
  assert.doesNotMatch(bootstrap, /Set-Content.*ADMIN_ACCESS_KEY|\.env/i);
});

test('launcher does not place secrets in command arguments or repository paths', () => {
  assert.doesNotMatch(launcher, /ArgumentList\.Add\(.*ADMIN_ACCESS_KEY|ArgumentList\.Add\(.*LOCAL_OPERATOR_TOKEN/i);
  assert.match(launcher, /psi\.EnvironmentVariables\['ADMIN_ACCESS_KEY'\]/);
  assert.match(launcher, /psi\.EnvironmentVariables\['LOCAL_OPERATOR_TOKEN'\]/);
});
