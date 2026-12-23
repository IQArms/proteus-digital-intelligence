import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export async function backupSqlite({ sourcePath, backupPath }) {
  if (!sourcePath || !backupPath || sourcePath === backupPath) throw new Error('Distinct SQLite source and backup paths are required.');
  mkdirSync(dirname(backupPath), { recursive: true });
  const source = new DatabaseSync(sourcePath); const destination = new DatabaseSync(backupPath);
  try { source.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`); const check = destination.prepare('PRAGMA integrity_check').get(); if (check.integrity_check !== 'ok') throw new Error('SQLite integrity check failed.'); } finally { destination.close(); source.close(); }
  return { path: backupPath, sha256: createHash('sha256').update(readFileSync(backupPath)).digest('hex') };
}
