import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const worker = join(dirname(fileURLToPath(import.meta.url)), '..', 'worker.mjs');

function run(envValue) {
  const env = { ...process.env, STORAGE_BACKEND: 'memory', PROTEUS_RUNTIME_DIAGNOSTIC: envValue };
  if (envValue === undefined) delete env.PROTEUS_RUNTIME_DIAGNOSTIC;
  const args = envValue === 'true' ? [worker] : ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(worker).href)})`];
  return spawnSync(process.execPath, args, { cwd: dirname(worker), env, encoding: 'utf8', timeout: 5000 });
}

test('exact diagnostic flag emits one sanitized snapshot and exits before runtime startup', () => {
  const result = run('true');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const lines = result.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 1);
  const snapshot = JSON.parse(lines[0]);
  assert.equal(snapshot.diagnosticMode.active, true);
  assert.equal(snapshot.diagnosticMode.continuedToWorker, false);
  assert.equal(snapshot.storage.backend, 'memory');
  assert.equal(Object.hasOwn(snapshot.credentials, 'tavily'), true);
});

test('missing or non-exact diagnostic flag does not activate the diagnostic branch', () => {
  for (const value of [undefined, 'false', 'TRUE', '1']) {
    const result = run(value);
    assert.equal(result.stdout, '', `unexpected diagnostic output for ${value}`);
    assert.equal(result.status, 0, `${value}: ${result.stderr}`);
  }
});
