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
