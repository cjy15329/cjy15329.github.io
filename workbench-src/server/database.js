import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setupProjects, seedProjects } from './projects/index.js';
import { setupProductivity, seedProductivity } from './productivity/index.js';
import { migrateCore } from './schema.js';

export function openDatabase({ dataDir, seed }) {
  mkdirSync(join(dataDir, 'photos'), { recursive: true });
  const db = new Database(join(dataDir, 'workbench.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS login_limits (
      ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL,
      link TEXT, created_at INTEGER NOT NULL, read_at INTEGER,
      dedupe_key TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(read_at, id);
  `);
  setupProjects(db);
  setupProductivity(db);
  migrateCore(db);
  db.transaction(() => {
    const now = Date.now();
    if (seed) {
      // 标记只在演示模式首次开启时写入，重启时保留用户的演示编辑。
      const insert = db.prepare("INSERT OR IGNORE INTO settings (key,value) VALUES ('demoSeeded','true')").run();
      if (insert.changes) {
        seedProjects(db, now);
        seedProductivity(db, now);
      }
    } else {
      db.prepare('DELETE FROM notifications WHERE dedupe_key LIKE ?').run('demo:%');
      db.prepare('DELETE FROM notification_keys WHERE key LIKE ?').run('demo:%');
      db.exec("DELETE FROM test_projects WHERE demo=1; DELETE FROM todos WHERE demo=1; DELETE FROM settings WHERE key='demoSeeded'");
    }
  })();
  return db;
}
