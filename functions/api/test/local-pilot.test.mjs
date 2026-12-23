import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { acquireLocalWorkerLock } from '../lib/local-worker-lock.mjs';

test('local worker lock prevents duplicate startup and releases safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proteus-worker-')); const path = join(dir, 'worker.lock'); const first = acquireLocalWorkerLock(path); assert.throws(() => acquireLocalWorkerLock(path), /already running/); first.release(); const second = acquireLocalWorkerLock(path); second.release(); rmSync(dir, { recursive: true, force: true });
});
