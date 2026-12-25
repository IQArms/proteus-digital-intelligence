import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { isDirectWorkerExecution } from '../worker.mjs';

test('worker entrypoint recognizes a Windows-style relative invocation', () => {
  const moduleUrl = pathToFileURL(resolve('worker.mjs')).href;
  assert.equal(isDirectWorkerExecution('worker.mjs', moduleUrl), true);
  assert.equal(isDirectWorkerExecution('..\\api\\worker.mjs', moduleUrl), true);
  assert.equal(isDirectWorkerExecution(undefined, moduleUrl), false);
});
