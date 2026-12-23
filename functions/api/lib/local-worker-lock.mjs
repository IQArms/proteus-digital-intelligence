import { existsSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export function acquireLocalWorkerLock(path) {
  if (typeof path !== 'string' || !path) throw new Error('WORKER_LOCK_PATH is required.');
  mkdirSync(dirname(path), { recursive: true });
  let fd;
  try { fd = openSync(path, 'wx'); } catch { throw new Error('A local worker is already running.'); }
  const owner = randomUUID();
  return { owner, release() { try { closeSync(fd); unlinkSync(path); } catch { /* crash-safe stale lock requires operator cleanup */ } } };
}
