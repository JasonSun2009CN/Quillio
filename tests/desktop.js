import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quillio-desktop-'));
const executablePath = process.env.QUILLIO_TEST_APP;
const args = ['--user-data-dir=' + root];
if (!executablePath) args.push('.');
const app = await _electron.launch({ args, executablePath, timeout: 15000, env: { ...process.env, HOME: root } });
const child = app.process();
try {
  const window = await app.firstWindow({ timeout: 10000 });
  const dir = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(fs.realpathSync(dir), fs.realpathSync(root));
  const { page } = await window.evaluate(async () => (await fetch('/api/pages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":"Quit test"}',
  })).json());
  await window.evaluate(id => { location.hash = '#/page/' + id; }, page.id);
  await window.waitForFunction(() => document.querySelector('textarea.page-title')?.value === 'Quit test');
  const archive = path.join(root, 'test.quillio');
  const response = await window.request.post(new URL('/api/backup', window.url()).href);
  assert.equal(response.status(), 200);
  fs.writeFileSync(archive, await response.body());
  await app.evaluate(async ({ Menu, dialog }, file) => {
    const workspace = Menu.getApplicationMenu().items.find(item => item.label === 'Workspace');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async () => ({ response: 0 });
    dialog.showErrorBox = (_, message) => { throw new Error(message); };
    await workspace.submenu.items[0].click();
  }, archive);
  await window.waitForFunction(() => document.readyState === 'complete');
  const marker = path.join(root, 'active-workspace');
  for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await new Promise(resolve => setTimeout(resolve, 50));
  const restored = new Database(path.join(root, fs.readFileSync(marker, 'utf8'), 'quillio.db'), { readonly: true });
  assert.equal(restored.prepare('SELECT title FROM pages WHERE id = ?').get(page.id).title, 'Quit test');
  restored.close();
  await window.locator('.block-editable').first().fill('saved on quit');
  await app.close();
  const db = new Database(path.join(root, 'data/quillio.db'), { readonly: true });
  assert.equal(db.prepare('SELECT html FROM blocks WHERE page_id = ?').get(page.id).html, 'saved on quit');
  db.close();
  console.log('Desktop quit saved the pending edit.');
} finally {
  if (child.exitCode === null) await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
