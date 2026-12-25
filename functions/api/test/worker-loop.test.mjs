import test from 'node:test';
import assert from 'node:assert/strict';
import { startWorker } from '../worker.mjs';

test('isolated worker loop invokes recovery and stops cleanly', async () => {
  let ticks = 0;
  const worker = startWorker({ intervalMs: 60_000, recover: async () => { ticks++; return []; } });
  await worker.tick();
  assert.equal(ticks, 1);
  worker.stop();
  assert.deepEqual(await worker.tick(), []);
});
