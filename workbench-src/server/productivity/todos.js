import express from 'express';
import { recordAudit } from '../audit.js';

const priorities = ['high', 'medium', 'low'];
const repeatRules = ['none', 'daily', 'weekly', 'weekdays', 'monthly'];
const day = 86_400_000;
const shanghaiOffset = 8 * 3_600_000;

export function setupTodos(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      dueAt INTEGER,
      priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
      tag TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)),
      seedKey TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS todos_pending_due ON todos (dueAt)
      WHERE completed = 0 AND dueAt IS NOT NULL;
  `);
  db.transaction(() => {
    const columns = db.prepare('PRAGMA table_info(todos)').all().map(column => column.name);
    if (!columns.includes('repeatRule')) db.exec("ALTER TABLE todos ADD COLUMN repeatRule TEXT NOT NULL DEFAULT 'none'");
    if (!columns.includes('deletedAt')) db.exec('ALTER TABLE todos ADD COLUMN deletedAt INTEGER');
    if (!columns.includes('repeatAnchor')) db.exec('ALTER TABLE todos ADD COLUMN repeatAnchor INTEGER');
    if (!columns.includes('nextOccurrenceId')) db.exec('ALTER TABLE todos ADD COLUMN nextOccurrenceId INTEGER');
    if (!columns.includes('sortOrder')) {
      db.exec(`ALTER TABLE todos ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0;
        WITH ranked AS (
          SELECT id, row_number() OVER (ORDER BY completed, dueAt IS NULL, dueAt,
            CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id DESC) AS position FROM todos
        )
        UPDATE todos SET sortOrder=(SELECT position FROM ranked WHERE ranked.id=todos.id);`);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS todo_subtasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      todoId INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      position INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS todo_subtasks_parent ON todo_subtasks(todoId, position);`);
  })();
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

function fields(input, previous = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('待办内容格式无效');
  const next = {
    title: '', notes: '', dueAt: null, priority: 'medium', tag: '工作', completed: false, repeatRule: 'none', ...previous,
  };
  for (const key of ['title', 'notes', 'dueAt', 'priority', 'tag', 'completed', 'repeatRule']) {
    if (Object.hasOwn(input, key)) next[key] = input[key];
  }
  if (!priorities.includes(next.priority)) fail('优先级无效');
  if (!repeatRules.includes(next.repeatRule)) fail('待办重复规则无效');
  if (next.dueAt !== null && (!Number.isSafeInteger(next.dueAt) || !Number.isFinite(new Date(next.dueAt).getTime()))) {
    fail('到期时间必须是 UTC 毫秒时间戳');
  }
  if (typeof next.completed !== 'boolean') fail('完成状态无效');
  if (next.repeatRule !== 'none' && next.dueAt == null) fail('重复待办需要填写到期时间');
  const repeatAnchor = next.repeatRule === 'monthly'
    ? next.dueAt === previous.dueAt && previous.repeatAnchor
      ? previous.repeatAnchor : new Date(next.dueAt + shanghaiOffset).getUTCDate()
    : null;
  return {
    title: text(next.title, '标题', 200, true),
    notes: text(next.notes, '备注', 8000),
    tag: text(next.tag, '标签', 30, true),
    dueAt: next.dueAt,
    priority: next.priority,
    completed: Number(next.completed),
    repeatRule: next.repeatRule,
    repeatAnchor,
  };
}

function todoView({ seedKey, nextOccurrenceId, ...row }, subtasks = []) {
  return { ...row, completed: Boolean(row.completed), demo: Boolean(row.demo),
    subtasks: subtasks.map(({ id, title, completed }) => ({ id, title, completed: Boolean(completed) })) };
}

function nextDueAt({ dueAt, repeatRule, repeatAnchor }) {
  if (repeatRule === 'daily') return dueAt + day;
  if (repeatRule === 'weekly') return dueAt + day * 7;
  if (repeatRule === 'weekdays') {
    let result = dueAt + day;
    while ([0, 6].includes(new Date(result + shanghaiOffset).getUTCDay())) result += day;
    return result;
  }
  const next = new Date(dueAt + shanghaiOffset);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const end = new Date(next);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(repeatAnchor, end.getUTCDate()));
  return next.getTime() - shanghaiOffset;
}

export function todosRouter({ db, onChange = () => {} }) {
  const router = express.Router();
  const get = db.prepare('SELECT * FROM todos WHERE id = ?');
  const list = db.prepare('SELECT * FROM todos WHERE deletedAt IS NULL ORDER BY completed, sortOrder, id');
  const subtasks = db.prepare('SELECT * FROM todo_subtasks WHERE todoId=? ORDER BY position, id');
  const listSubtasks = db.prepare('SELECT * FROM todo_subtasks ORDER BY todoId, position, id');
  const insert = db.prepare(`
    INSERT INTO todos (title, notes, dueAt, priority, tag, completed, createdAt, updatedAt, repeatRule, repeatAnchor, sortOrder, demo)
    VALUES (@title, @notes, @dueAt, @priority, @tag, @completed, @now, @now, @repeatRule, @repeatAnchor,
      COALESCE((SELECT MAX(sortOrder) FROM todos), 0) + 1, @demo)
  `);
  const update = db.prepare(`
    UPDATE todos SET title = @title, notes = @notes, dueAt = @dueAt, priority = @priority,
      tag = @tag, completed = @completed, repeatRule=@repeatRule, repeatAnchor=@repeatAnchor, updatedAt = @now WHERE id = @id
  `);
  const remove = db.prepare('UPDATE todos SET deletedAt=? WHERE id=? AND deletedAt IS NULL');
  const insertSubtask = db.prepare('INSERT INTO todo_subtasks (todoId,title,completed,position) VALUES (?,?,?,?)');
  const updateSubtask = db.prepare('UPDATE todo_subtasks SET title=?, completed=?, position=? WHERE id=? AND todoId=?');
  const removeSubtask = db.prepare('DELETE FROM todo_subtasks WHERE id=? AND todoId=?');
  const getView = id => todoView(get.get(id), subtasks.all(id));

  function replaceSubtasks(todoId, input) {
    if (input === undefined) return;
    if (!Array.isArray(input) || input.length > 50) fail('最多可添加 50 条子任务');
    const existing = new Set(subtasks.all(todoId).map(item => item.id));
    input.forEach((item, position) => {
      const title = text(item?.title, '子任务标题', 200, true);
      const completed = item.completed ?? false;
      if (typeof completed !== 'boolean') fail('子任务完成状态无效');
      if (item.id == null) insertSubtask.run(todoId, title, Number(completed), position);
      else {
        if (!existing.delete(item.id)) fail('子任务不存在或重复');
        updateSubtask.run(title, Number(completed), position, item.id, todoId);
      }
    });
    for (const id of existing) removeSubtask.run(id, todoId);
  }

  function createSuccessor(row, now) {
    if (!row.completed || row.repeatRule === 'none' || row.nextOccurrenceId != null) return;
    const dueAt = nextDueAt(row);
    if (!Number.isSafeInteger(dueAt) || !Number.isFinite(new Date(dueAt).getTime())) return;
    const { lastInsertRowid } = insert.run({ ...row, completed: 0, dueAt, now });
    for (const item of subtasks.all(row.id)) insertSubtask.run(lastInsertRowid, item.title, 0, item.position);
    db.prepare('UPDATE todos SET nextOccurrenceId=? WHERE id=?').run(lastInsertRowid, row.id);
  }

  const createTodo = db.transaction((body, now) => {
    const { lastInsertRowid } = insert.run({ ...fields(body), now, demo: 0 });
    replaceSubtasks(lastInsertRowid, body.subtasks);
    createSuccessor(get.get(lastInsertRowid), now);
    return getView(lastInsertRowid);
  });
  const updateTodo = db.transaction((current, body, now) => {
    update.run({ ...fields(body, todoView(current)), now, id: current.id });
    replaceSubtasks(current.id, body.subtasks);
    if (!current.completed) createSuccessor(get.get(current.id), now);
    return getView(current.id);
  });
  const reorder = db.transaction(ids => {
    const ordered = list.all().map(item => item.id);
    const requested = new Set(ids);
    if (requested.size !== ids.length || ids.some(id => !ordered.includes(id))) fail('待办列表已更新，请刷新后重新排序', 409);
    const move = db.prepare('UPDATE todos SET sortOrder=? WHERE id=?');
    let cursor = 0;
    ordered.forEach((id, position) => move.run(position, requested.has(id) ? ids[cursor++] : id));
  });

  router.get('/', (_request, response) => {
    const grouped = new Map();
    for (const subtask of listSubtasks.all()) {
      if (!grouped.has(subtask.todoId)) grouped.set(subtask.todoId, []);
      grouped.get(subtask.todoId).push(subtask);
    }
    response.json(list.all().map(row => todoView(row, grouped.get(row.id))));
  });
  router.put('/order', (request, response) => {
    const ids = request.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 10_000 || ids.some(id => !Number.isSafeInteger(id) || id < 1)) {
      fail('待办排序格式无效');
    }
    reorder(ids);
    response.sendStatus(204);
  });
  router.post('/', (request, response) => {
    const created = createTodo(request.body, Date.now());
    recordAudit(db, '工作台', '创建待办', created.title, '');
    onChange();
    response.status(201).json(created);
  });
  router.patch('/:id', (request, response) => {
    const current = get.get(request.params.id);
    if (!current) fail('待办不存在', 404);
    const updated = updateTodo(current, request.body, Date.now());
    onChange();
    response.json(updated);
  });
  router.patch('/:id/subtasks/:subtaskId', (request, response) => {
    const { completed } = request.body ?? {};
    if (typeof completed !== 'boolean') fail('子任务完成状态无效');
    const update = db.prepare('UPDATE todo_subtasks SET completed=? WHERE id=? AND todoId=?')
      .run(Number(completed), request.params.subtaskId, request.params.id);
    if (!update.changes) fail('子任务不存在', 404);
    response.json(getView(request.params.id));
  });
  router.delete('/:id', (request, response) => {
    const row = get.get(request.params.id);
    if (!row || row.deletedAt != null) fail('待办不存在', 404);
    remove.run(Date.now(), request.params.id);
    recordAudit(db, '工作台', '删除待办（进回收站）', row.title, '');
    onChange();
    response.sendStatus(204);
  });
  router.get('/trash', (_request, response) => {
    const rows = db.prepare('SELECT * FROM todos WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC').all();
    response.json(rows.map(row => todoView(row, subtasks.all(row.id))));
  });
  router.post('/:id/restore', (request, response) => {
    if (!db.prepare('UPDATE todos SET deletedAt=NULL WHERE id=? AND deletedAt IS NOT NULL').run(request.params.id).changes) fail('回收站中没有这条待办', 404);
    recordAudit(db, '工作台', '恢复待办', get.get(request.params.id)?.title || '', '');
    onChange();
    response.json(getView(request.params.id));
  });
  router.delete('/trash/:id', (request, response) => {
    const row = get.get(request.params.id);
    if (!row || row.deletedAt == null) fail('回收站中没有这条待办', 404);
    db.transaction(() => {
      db.prepare('DELETE FROM todo_subtasks WHERE todoId=?').run(request.params.id);
      db.prepare('DELETE FROM todos WHERE id=?').run(request.params.id);
    })();
    recordAudit(db, '工作台', '彻底删除待办', row.title, '');
    response.sendStatus(204);
  });
  return router;
}

export function scanTodoReminders({ db, settings, notify, now }) {
  const remindAhead = settings.todoReminderMinutes * 60_000;
  const upcoming = db.prepare(`
    SELECT id, title, dueAt, demo FROM todos WHERE completed = 0 AND deletedAt IS NULL AND dueAt <= ?
  `).all(now + remindAhead);
  for (const todo of upcoming) {
    const isDue = todo.dueAt <= now;
    const remaining = Math.ceil((todo.dueAt - now) / 60_000);
    notify({
      title: `待办${isDue ? '已到期' : '即将到期'} · ${todo.title}`,
      body: isDue ? `「${todo.title}」已到期。` : `「${todo.title}」将在 ${remaining} 分钟后到期。`,
      category: 'todo',
      link: '#/todos',
      // 同一个到期时间只产生一次提醒，重新设定到期时间后可以再次提醒。
      key: `${todo.demo ? 'demo:' : ''}todo:${todo.id}:due:${todo.dueAt}`,
    });
  }
}

export function seedTodos(db, now) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO todos (title, notes, dueAt, priority, tag, createdAt, updatedAt, demo, seedKey)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  const hour = 3_600_000;
  db.transaction(() => {
    insert.run('示例 · 核对试验箱记录', '示例待办，用于体验到期提醒。', now + hour, 'high', '工作', now, now, 'chamber');
    insert.run('示例 · 补齐样品照片', '示例待办，用于体验逾期状态。', now - hour, 'medium', '工作', now, now, 'photo');
    insert.run('示例 · 整理本周清单', '', now + 24 * hour, 'low', '生活', now, now, 'weekly');
  })();
}
