import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { create, extract } from 'tar';
import { schemaVersion } from './migrate.js';

async function checksum(file) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest('hex');
}

// Uploads are immutable. Capture the database first, then the referenced files.
export async function createBackup(db, uploads, destination) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'quillio-'));
  try {
    await db.backup(path.join(cwd, 'quillio.db'));
    await fs.mkdir(path.join(cwd, 'uploads'));
    const files = ['quillio.db'];
    for (const entry of await fs.readdir(uploads, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = 'uploads/' + entry.name;
      await fs.copyFile(path.join(uploads, entry.name), path.join(cwd, name));
      files.push(name);
    }
    const hashes = {};
    for (const name of files) hashes[name] = await checksum(path.join(cwd, name));
    await fs.writeFile(path.join(cwd, 'manifest.json'), JSON.stringify({ format: 1, hashes }));
    await create({ cwd, gzip: true, file: destination, portable: true, noDirRecurse: true },
      ['manifest.json', ...files]);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}

// Restore only trusted personal archives, never into the running workspace.
export async function restoreBackup(file, destination) {
  const target = path.resolve(destination);
  const cwd = await fs.mkdtemp(target + '.staging-');
  try {
    const names = new Set();
    let invalid = false;
    await extract({
      cwd, file, strict: true,
      filter(name, entry) {
        if (entry.type !== 'File' || names.has(name) ||
            !/^(manifest\.json|quillio\.db|uploads\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9]+)?)$/.test(name)) {
          invalid = true;
          return false;
        }
        names.add(name);
        return true;
      },
    });
    if (invalid || !names.delete('manifest.json') || !names.has('quillio.db')) throw new Error('Invalid backup.');
    const { format, hashes } = JSON.parse(await fs.readFile(path.join(cwd, 'manifest.json'), 'utf8'));
    if (format !== 1 || Object.keys(hashes).length !== names.size) throw new Error('Incomplete backup.');
    for (const name of names) {
      if (hashes[name] !== await checksum(path.join(cwd, name))) throw new Error('Damaged backup: ' + name);
    }
    const snapshot = new Database(path.join(cwd, 'quillio.db'), { readonly: true });
    try {
      if (snapshot.pragma('user_version', { simple: true }) > schemaVersion) throw new Error('Upgrade Quillio first.');
      if (snapshot.pragma('integrity_check', { simple: true }) !== 'ok' || snapshot.pragma('foreign_key_check').length) {
        throw new Error('Invalid database.');
      }
      snapshot.prepare('SELECT id FROM pages LIMIT 1').get();
    } finally {
      snapshot.close();
    }
    await fs.unlink(path.join(cwd, 'manifest.json'));
    await fs.mkdir(path.join(cwd, 'uploads'), { recursive: true });
    // Reserve a new directory without replacing an existing workspace.
    await fs.mkdir(target);
    try {
      await fs.rename(cwd, target);
    } catch (error) {
      if (process.platform !== 'win32') throw error;
      // Windows cannot rename onto an empty directory.
      await fs.rmdir(target);
      await fs.rename(cwd, target);
    }
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}
