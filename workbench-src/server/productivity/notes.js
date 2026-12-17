import express from 'express';
import { recordAudit } from '../audit.js';

const colors = ['default', 'yellow', 'green', 'pink', 'purple', 'blue'];

export function setupNotes(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'default' CHECK (color IN ('default', 'yellow', 'green', 'pink', 'purple', 'blue')),
      pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      deletedAt INTEGER
    );
    CREATE INDEX IF NOT EXISTS notes_pinned_updated ON notes (pinned DESC, updatedAt DESC)
      WHERE deletedAt IS NULL;
  `);
}

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function text(value, label, max, required = false) {
  if (typeof value !== 'string') fail(`${label}必须为文字`);
  const cleaned = value.trim();
  if (required && !cleaned) fail(`请填写${label}`);
  if (cleaned.length > max) fail(`${label}最多 ${max} 个字符`);
  return cleaned;
}

function noteView(row) {
  const { ...rest } = row;
  return { ...rest, pinned: Boolean(row.pinned) };
}

export function notesRouter({ db }) {
  const router = express.Router();
  const get = db.prepare('SELECT * FROM notes WHERE id = ?');
  const list = db.prepare('SELECT * FROM notes WHERE deletedAt IS NULL ORDER BY pinned DESC, updatedAt DESC, id DESC');
  const insert = db.prepare('INSERT INTO notes (content, color, pinned, createdAt, updatedAt) VALUES (@content, @color, 0, @now, @now)');
  const update = db.prepare('UPDATE notes SET content = @content, color = @color, pinned = @pinned, updatedAt = @now WHERE id = @id');
  const remove = db.prepare('UPDATE notes SET deletedAt = ? WHERE id = ? AND deletedAt IS NULL');

  function fields(input, previous = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('随心记内容格式无效');
    const next = { content: '', color: 'default', pinned: false, ...previous };
    for (const key of ['content', 'color', 'pinned']) {
      if (Object.hasOwn(input, key)) next[key] = input[key];
    }
    if (!colors.includes(next.color)) fail('随心记颜色无效');
    if (typeof next.pinned !== 'boolean') fail('置顶状态无效');
    return { content: text(next.content, '随心记内容', 8000, true), color: next.color, pinned: Number(next.pinned) };
  }

  router.get('/', (_request, response) => {
    response.json(list.all().map(noteView));
  });
  router.post('/', (request, response) => {
    const now = Date.now();
    const { lastInsertRowid } = insert.run({ ...fields(request.body), now });
    recordAudit(db, '工作台', '创建随心记', '', '');
    response.status(201).json(noteView(get.get(lastInsertRowid)));
  });
  router.patch('/:id', (request, response) => {
    const current = get.get(request.params.id);
    if (!current || current.deletedAt != null) fail('随心记不存在', 404);
    const now = Date.now();
    update.run({ ...fields(request.body, noteView(current)), now, id: current.id });
    response.json(noteView(get.get(current.id)));
  });
  router.delete('/:id', (request, response) => {
    const row = get.get(request.params.id);
    if (!row || row.deletedAt != null) fail('随心记不存在', 404);
    remove.run(Date.now(), request.params.id);
    recordAudit(db, '工作台', '删除随心记（进回收站）', '', '');
    response.sendStatus(204);
  });
  router.get('/trash', (_request, response) => {
    const rows = db.prepare('SELECT * FROM notes WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC').all();
    response.json(rows.map(noteView));
  });
  router.post('/:id/restore', (request, response) => {
    if (!db.prepare('UPDATE notes SET deletedAt = NULL WHERE id = ? AND deletedAt IS NOT NULL').run(request.params.id).changes) fail('回收站中没有这条随心记', 404);
    recordAudit(db, '工作台', '恢复随心记', '', '');
    response.json(noteView(get.get(request.params.id)));
  });
  router.delete('/trash/:id', (request, response) => {
    const row = get.get(request.params.id);
    if (!row || row.deletedAt == null) fail('回收站中没有这条随心记', 404);
    db.prepare('DELETE FROM notes WHERE id = ?').run(request.params.id);
    recordAudit(db, '工作台', '彻底删除随心记', '', '');
    response.sendStatus(204);
  });
  return router;
}
