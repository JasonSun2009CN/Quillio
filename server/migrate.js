import fs from 'node:fs';
import path from 'node:path';

const steps = [
  (db) => {
    db.exec(fs.readFileSync(new URL('./migrations/001.sql', import.meta.url), 'utf8'));
    if (!db.pragma('table_info(pages)').some(column => column.name === 'folder_id')) {
      db.exec('ALTER TABLE pages ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL');
    }
    db.exec('CREATE INDEX IF NOT EXISTS pages_folder ON pages(folder_id, sort_order)');
  },
];

export const schemaVersion = steps.length;

export function migrate(db, directory) {
  const version = db.pragma('user_version', { simple: true });
  if (version > schemaVersion) throw new Error('This workspace needs a newer version of Quillio.');
  if (version === schemaVersion) return;
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get()) {
    const snapshots = path.join(directory, 'backups');
    fs.mkdirSync(snapshots, { recursive: true });
    db.prepare('VACUUM INTO ?').run(path.join(snapshots, `before-v${version + 1}-${Date.now()}.db`));
  }
  db.transaction(() => {
    for (let i = version; i < steps.length; i++) {
      steps[i](db);
      db.pragma(`user_version = ${i + 1}`);
    }
  }).immediate();
}
