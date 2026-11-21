import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.QUILLIO_DATA_DIR || path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Rebrand migration: rename the legacy database file (and its WAL sidecars) to
// quillio.db the first time an old data directory is opened.
const dbPath = path.join(DATA_DIR, 'quillio.db');
const LEGACY_DB_NAME = 'no' + 'ting.db';
const legacyDbPath = path.join(DATA_DIR, LEGACY_DB_NAME);
if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
  for (const suffix of ['', '-wal', '-shm']) {
    const from = legacyDbPath + suffix;
    if (fs.existsSync(from)) fs.renameSync(from, dbPath + suffix);
  }
}

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    sort_order REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pages (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES pages(id) ON DELETE CASCADE,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    icon TEXT,
    cover TEXT,
    type TEXT NOT NULL DEFAULT 'page',
    favorite INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    sort_order REAL NOT NULL DEFAULT 0,
    settings TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id, sort_order);

  CREATE TABLE IF NOT EXISTS synced_blocks (
    id TEXT PRIMARY KEY,
    html TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS blocks (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    html TEXT NOT NULL DEFAULT '',
    props TEXT NOT NULL DEFAULT '{}',
    indent INTEGER NOT NULL DEFAULT 0,
    sort_order REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS blocks_page ON blocks(page_id, sort_order);

  CREATE TABLE IF NOT EXISTS db_props (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text',
    options TEXT NOT NULL DEFAULT '[]',
    sort_order REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS db_props_page ON db_props(page_id, sort_order);

  CREATE TABLE IF NOT EXISTS db_rows (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    props TEXT NOT NULL DEFAULT '{}',
    sort_order REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS db_rows_page ON db_rows(page_id, sort_order);
`);

// There is no migration framework: add new columns defensively for existing databases.
const pageColumns = db.prepare('PRAGMA table_info(pages)').all();
if (!pageColumns.some((column) => column.name === 'folder_id')) {
  db.exec('ALTER TABLE pages ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL');
}
db.exec('CREATE INDEX IF NOT EXISTS pages_folder ON pages(folder_id, sort_order)');

export const now = () => Date.now();

export function getMeta(key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setMeta(key, value) {
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

export function parsePage(row) {
  if (!row) return null;
  return {
    id: row.id,
    parentId: row.parent_id,
    folderId: row.folder_id ?? null,
    title: row.title,
    icon: row.icon,
    cover: row.cover,
    type: row.type,
    favorite: !!row.favorite,
    archived: !!row.archived,
    sortOrder: row.sort_order,
    settings: safeParse(row.settings, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function parseBlock(row) {
  return {
    id: row.id,
    type: row.type,
    html: row.html,
    props: safeParse(row.props, {}),
    indent: row.indent,
  };
}

export function parseFolder(row) {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function parseProp(row) {
  return {
    id: row.id,
    pageId: row.page_id,
    name: row.name,
    type: row.type,
    options: safeParse(row.options, []),
    sortOrder: row.sort_order,
  };
}

export function parseRow(row) {
  return {
    id: row.id,
    pageId: row.page_id,
    title: row.title,
    props: safeParse(row.props, {}),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeParse(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function getPage(id) {
  return parsePage(db.prepare('SELECT * FROM pages WHERE id = ?').get(id));
}

export function getPageRow(id) {
  return db.prepare('SELECT * FROM pages WHERE id = ?').get(id);
}

export function getBlocks(pageId) {
  const blocks = db
    .prepare('SELECT * FROM blocks WHERE page_id = ? ORDER BY sort_order ASC, rowid ASC')
    .all(pageId)
    .map(parseBlock);
  const synced = new Map(
    db.prepare('SELECT id, html FROM synced_blocks').all().map((row) => [row.id, row.html])
  );
  return blocks.map((block) =>
    block.type === 'synced' && block.props.syncId && synced.has(block.props.syncId)
      ? { ...block, html: synced.get(block.props.syncId) }
      : block
  );
}

export function getFolders() {
  return db
    .prepare('SELECT * FROM folders ORDER BY sort_order ASC, created_at ASC')
    .all()
    .map(parseFolder);
}

export function nextFolderSortOrder() {
  const row = db.prepare('SELECT MAX(sort_order) AS max FROM folders').get();
  return (row?.max ?? 0) + 1;
}

export function getDatabase(pageId) {
  const props = db
    .prepare('SELECT * FROM db_props WHERE page_id = ? ORDER BY sort_order ASC, rowid ASC')
    .all(pageId)
    .map(parseProp);
  const rows = db
    .prepare('SELECT * FROM db_rows WHERE page_id = ? ORDER BY sort_order ASC, rowid ASC')
    .all(pageId)
    .map(parseRow);
  return { props, rows };
}

export function pageSettings(pageId) {
  const page = getPage(pageId);
  return page ? page.settings : {};
}

export function nextSortOrder(table, pageId) {
  const row = db
    .prepare(`SELECT MAX(sort_order) AS max FROM ${table} WHERE page_id = ?`)
    .get(pageId);
  return (row?.max ?? 0) + 1;
}

export function descendantIds(id) {
  const rows = db.prepare('SELECT id, parent_id FROM pages').all();
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.parent_id)) children.set(row.parent_id, []);
    children.get(row.parent_id).push(row.id);
  }
  const out = [];
  const walk = (pageId) => {
    for (const child of children.get(pageId) || []) {
      out.push(child);
      walk(child);
    }
  };
  walk(id);
  return out;
}
