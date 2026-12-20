import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { restoreBackup } from './backup.js';
import { migrate, schemaVersion } from './migrate.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quillio-test-'));
process.env.QUILLIO_DATA_DIR = path.join(root, 'data');
process.env.QUILLIO_PASSWORD = 'test';
const { startServer } = await import('./index.js');
const { db, UPLOAD_DIR } = await import('./db.js');
const server = await startServer({ port: 0, host: '127.0.0.1' });
const url = 'http://127.0.0.1:' + server.port + '/api';
after(async () => {
  await server.close();
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function call(route, method = 'GET', body) {
  return fetch(url + route, {
    method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from('user:test').toString('base64') },
  });
}

test('health remains public with authentication enabled, workspace stays private', async () => {
  assert.equal((await fetch(url + '/health')).status, 200);
  assert.equal((await fetch(url + '/bootstrap')).status, 401);
  assert.equal((await fetch(url + '/backup', { method: 'POST' })).status, 401);
});

test('full snapshots reject stale writes and allow retries after a lost response', async () => {
  const { page, revision } = await (await call('/pages', 'POST', { title: 'One' })).json();
  const route = '/pages/' + page.id;
  const blocks = [{ id: 'first', type: 'paragraph', html: 'saved' }];
  const put = data => call(route + '/blocks', 'PUT', data);
  const saved = await (await put({ blocks, revision })).json();
  assert.ok(saved.revision && saved.revision !== revision);
  assert.equal((await put({ blocks, revision })).status, 200);
  assert.equal((await put({ blocks: [{ ...blocks[0], html: 'stale' }], revision })).status, 409);
  assert.equal((await call(route, 'PATCH', { title: 'Two', previousTitle: 'Old' })).status, 409);
  assert.equal((await (await call(route)).json()).blocks[0].html, 'saved');
});

test('invalid and oversized edits leave the whole previous page intact', async () => {
  const { page, blocks, revision } = await (await call('/pages', 'POST', {})).json();
  const route = '/pages/' + page.id;
  const block = { id: 'b', type: 'paragraph', html: 'x' };
  for (const input of [
    null, [], [null], [block, block], [{ ...block, html: 'x'.repeat(200001) }],
    Array(5001).fill(block), [{ ...block, type: 'mcq', props: { note: 'x'.repeat(20001) } }],
    [{ ...block, type: 'columns', props: { cells: ['x'.repeat(200001)] } }],
  ]) {
    assert.equal((await call(route + '/blocks', 'PUT', { blocks: input, revision })).status, 422);
  }
  assert.equal((await call(route + '/blocks', 'PUT', { blocks: [{ ...block, html: 'a'.repeat(6300000) }], revision })).status, 413);
  assert.deepEqual((await (await call(route)).json()).blocks, blocks);
});

test('download, restore and verify workspace with attachments, refusing overwrite and corruption', async () => {
  const { page } = await (await call('/pages', 'POST', { title: '快照' })).json();
  fs.writeFileSync(path.join(UPLOAD_DIR, 'img.png'), 'attachment');
  const response = await call('/backup', 'POST');
  assert.equal(response.status, 200);
  const backup = path.join(root, 'backup.quillio');
  const destination = path.join(root, 'copy');
  fs.writeFileSync(backup, Buffer.from(await response.arrayBuffer()));
  await restoreBackup(backup, destination);
  const copy = new Database(path.join(destination, 'quillio.db'), { readonly: true });
  assert.equal(copy.prepare('SELECT title FROM pages WHERE id = ?').get(page.id).title, '快照');
  copy.close();
  assert.equal(fs.readFileSync(path.join(destination, 'uploads/img.png'), 'utf8'), 'attachment');
  await assert.rejects(restoreBackup(backup, destination), { code: 'EEXIST' });
  fs.truncateSync(backup, 80);
  await assert.rejects(restoreBackup(backup, path.join(root, 'invalid')));
  assert.equal(fs.existsSync(path.join(root, 'invalid')), false);
});

test('upgrade unversioned database once and reject unknown future versions', () => {
  const old = new Database(path.join(root, 'legacy.db'));
  old.exec("CREATE TABLE pages(id TEXT PRIMARY KEY, title TEXT, parent_id TEXT, sort_order REAL); INSERT INTO pages VALUES ('p','keep',NULL,1)");
  migrate(old, root);
  migrate(old, root);
  assert.equal(old.pragma('user_version', { simple: true }), schemaVersion);
  assert.deepEqual(old.prepare('SELECT title, folder_id FROM pages').get(), { title: 'keep', folder_id: null });
  assert.equal(fs.readdirSync(path.join(root, 'backups')).length, 1);
  old.pragma('user_version = 9999');
  assert.throws(() => migrate(old, root), /newer version/);
  old.close();
});

test('empty workspace stays empty after initial setup', async () => {
  const { seedDatabase } = await import('./seed.js');
  db.exec('DELETE FROM pages');
  assert.equal(seedDatabase(), false);
});
