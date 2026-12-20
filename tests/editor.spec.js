import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let server, root, origin;
test.use({ channel: process.env.CHROME_CHANNEL || undefined });
test.beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'quillio-browser-'));
  process.env.QUILLIO_DATA_DIR = root;
  process.env.QUILLIO_PASSWORD = '';
  const { startServer } = await import('../server/index.js');
  server = await startServer({ host: '127.0.0.1', port: 0 });
  origin = 'http://127.0.0.1:' + server.port;
});
test.afterAll(async () => {
  if (server) {
    await server.close();
    (await import('../server/db.js')).db.close();
  }
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

async function openPage(page) {
  const response = await page.request.post(origin + '/api/pages', { data: { title: 'Draft test' } });
  const { page: item } = await response.json();
  await page.goto(origin + '/#/page/' + item.id);
  const editor = page.locator('.block-editable').first();
  await expect(editor).toBeVisible();
  return editor;
}

test('transient failure retries, preserving the newest text and title', async ({ page }) => {
  const editor = await openPage(page);
  let attempts = 0;
  await page.route('**/api/pages/*/blocks', async route => {
    if (++attempts === 1) await route.abort();
    else await route.continue();
  });
  await page.locator('textarea.page-title').fill('新标题');
  await editor.fill('第一段');
  await expect.poll(() => attempts).toBe(2);
  await expect(page.locator('.save-status')).toContainText('Saved');
  await page.reload();
  await expect(editor).toHaveText('第一段');
  await expect(page.locator('textarea.page-title')).toHaveValue('新标题');
  await expect(page.locator('.draft-notice')).toHaveCount(0);
});

test('overlapping edits are serialized and immediately flushed for desktop quit', async ({ page }) => {
  const editor = await openPage(page);
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  let attempts = 0;
  await page.route('**/api/pages/*/blocks', async route => {
    if (++attempts === 1) await wait;
    await route.continue();
  });
  await editor.fill('first');
  await expect.poll(() => attempts).toBe(1);
  await editor.fill('second');
  release();
  expect(await page.evaluate(() => window.quillioFlush())).toBe(true);
  await page.reload();
  await expect(editor).toHaveText('second');
});

test('two windows retain conflicting edits and recover a separate copy', async ({ page, context }) => {
  const editor = await openPage(page);
  const second = await context.newPage();
  await second.goto(page.url());
  const other = second.locator('.block-editable').first();
  await expect(other).toBeVisible();
  await editor.fill('original');
  expect(await page.evaluate(() => window.quillioFlush())).toBe(true);
  await other.fill('local copy');
  expect(await second.evaluate(() => window.quillioFlush())).toBe(false);
  await second.reload();
  await expect(other).toHaveText('original');
  await second.getByText('Recover as new page').click();
  await expect(other).toHaveText('local copy');
  await page.reload();
  await expect(editor).toHaveText('original');
});

test('download page separates Mac architectures and links beta builds to release notes', async ({ page }) => {
  const repo = 'https://github.com/JasonSun2009CN/Quillio/releases';
  const release = {
    tag_name: 'v0.1.0', html_url: repo + '/tag/v0.1.0', prerelease: false,
    assets: ['arm64', 'x64'].map(arch => ({
      name: 'Quillio-0.1.0-' + arch + '.dmg', browser_download_url: repo + '/download/' + arch,
    })),
  };
  await page.route('https://api.github.com/**', route => route.fulfill({ json: [release] }));
  await page.goto(new URL('../site/index.html', import.meta.url).href);
  for (const arch of ['arm64', 'x64']) {
    await expect(page.locator('[data-platform="mac-' + arch + '"]')).toHaveAttribute('href', repo + '/download/' + arch);
  }
  release.prerelease = true;
  await page.goto(new URL('../site/zh.html', import.meta.url).href);
  await expect(page.locator('[data-download]').first()).toHaveAttribute('href', release.html_url);
});
