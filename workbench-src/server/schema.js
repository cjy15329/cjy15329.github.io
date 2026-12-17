// SQLite 的 ADD COLUMN 不支持 IF NOT EXISTS，启动时检查旧库字段。
export function migrateCore(db) {
  db.transaction(() => {
    const sessions = new Set(db.pragma('table_info(sessions)').map(column => column.name));
    for (const [name, definition] of [
      ['public_id', 'TEXT'], ['created_at', 'INTEGER'], ['ip', 'TEXT'], ['user_agent', 'TEXT'],
    ]) {
      if (!sessions.has(name)) db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${definition}`);
    }
    db.exec(`
      UPDATE sessions SET public_id=lower(hex(randomblob(16))) WHERE public_id IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS sessions_public_id ON sessions(public_id);
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notification_keys (key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS audit_log_ts ON audit_log(ts DESC);
      INSERT OR IGNORE INTO notification_keys
        SELECT dedupe_key FROM notifications WHERE dedupe_key IS NOT NULL;
    `);
    const columns = db.pragma('table_info(notifications)');
    if (!columns.some(column => column.name === 'silent')) {
      db.exec('ALTER TABLE notifications ADD COLUMN silent INTEGER NOT NULL DEFAULT 0');
    }
  })();
}
