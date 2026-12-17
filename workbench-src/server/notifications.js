import { Router } from 'express';
import { httpError, safeLink } from './http.js';
import { notificationSilent } from './shanghai.js';

const categories = ['test', 'abnormal', 'todo', 'agent', 'system'];
const columns = 'id, title, body, category, link, created_at AS createdAt, read_at AS readAt, silent';
const asEvent = (event, data, id) => `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export function createNotifications(db, session, { getSettings = () => ({}), onCreated = () => {} } = {}) {
  const clients = new Set();
  const router = Router();
  const byId = db.prepare(`SELECT ${columns} FROM notifications WHERE id=?`);
  const insert = db.prepare('INSERT INTO notifications(title,body,category,link,created_at,dedupe_key,silent) VALUES (?,?,?,?,?,?,?)');
  const reserve = db.prepare('INSERT OR IGNORE INTO notification_keys VALUES (?)');
  const countUnread = db.prepare('SELECT count(*) AS unread FROM notifications WHERE read_at IS NULL');
  const lastId = db.prepare("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='notifications'),0) AS cursor");
  const unread = () => countUnread.get().unread;

  function write(client, chunk) {
    if (!session(client.req) || client.res.writableLength > 128 * 1024) {
      clients.delete(client);
      client.res.end();
      return;
    }
    client.res.write(chunk);
  }

  function broadcast(chunk) {
    for (const client of clients) write(client, chunk);
  }

  const create = db.transaction(({ title, body, category, link, key }) => {
    if (key && !reserve.run(key).changes) return null;
    const now = Date.now();
    const silent = Number(notificationSilent(getSettings(), category, now));
    const { lastInsertRowid } = insert.run(title, body, category, link ?? null, now, key ?? null, silent);
    return byId.get(lastInsertRowid);
  });

  function notify(input) {
    const item = create(input);
    if (!item) return null;
    broadcast(asEvent('notification', { item, unread: unread() }, item.id));
    onCreated(item);
    return item;
  }

  router.get('/', (req, res) => {
    const { category, before } = req.query;
    if (category && !categories.includes(category)) throw httpError(400, '未知通知分类');
    const boundary = before === undefined ? Number.MAX_SAFE_INTEGER : Number(before);
    if (!Number.isSafeInteger(boundary) || boundary < 1) throw httpError(400, '分页参数无效');
    const rows = category
      ? db.prepare(`SELECT ${columns} FROM notifications WHERE category=? AND id<? ORDER BY id DESC LIMIT 51`).all(category, boundary)
      : db.prepare(`SELECT ${columns} FROM notifications WHERE id<? ORDER BY id DESC LIMIT 51`).all(boundary);
    const items = rows.slice(0, 50);
    res.json({ items, unread: unread(), nextBefore: rows.length > 50 ? items.at(-1).id : null });
  });

  router.get('/unread', (_req, res) => res.json({ unread: unread() }));
  router.patch('/read-all', (_req, res) => {
    db.prepare('UPDATE notifications SET read_at=? WHERE read_at IS NULL').run(Date.now());
    const state = { unread: unread() };
    broadcast(asEvent('state', state));
    res.json(state);
  });
  router.patch('/:id/read', (req, res) => {
    const result = db.prepare('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?').run(Date.now(), req.params.id);
    if (!result.changes) throw httpError(404, '通知不存在');
    const state = { unread: unread() };
    broadcast(asEvent('state', state));
    res.json(state);
  });
  router.delete('/read', (_req, res) => {
    const { changes } = db.prepare('DELETE FROM notifications WHERE read_at IS NOT NULL').run();
    const state = { unread: unread() };
    broadcast(asEvent('state', state));
    res.json({ ...state, removed: changes });
  });
  router.delete('/:id', (req, res) => {
    if (!db.prepare('DELETE FROM notifications WHERE id=?').run(req.params.id).changes) throw httpError(404, '通知不存在');
    const state = { unread: unread() };
    broadcast(asEvent('state', state));
    res.json(state);
  });

  router.get('/stream', (req, res) => {
    if (clients.size >= 20) throw httpError(503, '实时连接已达上限');
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const cursor = lastId.get().cursor;
    const previous = req.get('Last-Event-ID');
    res.write('retry: 3000\n\n');
    if (previous && /^\d+$/.test(previous) && Number(previous) <= cursor) {
      const missed = db.prepare(`SELECT ${columns} FROM notifications WHERE id>? ORDER BY id DESC LIMIT 50`).all(Number(previous));
      const count = unread();
      for (const item of missed.reverse()) res.write(asEvent('notification', { item, unread: count }, item.id));
    }
    res.write(asEvent('ready', { unread: unread() }, cursor));
    const client = { req, res };
    clients.add(client);
    const heartbeat = setInterval(() => write(client, ': 心跳\n\n'), 20_000);
    res.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
    });
  });
  router.get('/:id', (req, res) => {
    const item = byId.get(req.params.id);
    if (!item) throw httpError(404, '通知不存在');
    res.json(item);
  });

  function externalNotify(validateToken) {
    return (req, res) => {
      if (!validateToken(req.get('X-Notify-Token'))) throw httpError(401, '推送令牌无效');
      const { title, body, category = 'agent', link } = req.body || {};
      if (typeof title !== 'string' || !title.trim() || title.length > 120) throw httpError(400, '标题须为 1–120 个字符');
      if (typeof body !== 'string' || !body.trim() || body.length > 4000) throw httpError(400, '正文须为 1–4000 个字符');
      if (!categories.includes(category)) throw httpError(400, '未知通知分类');
      res.status(201).json(notify({ title: title.trim(), body: body.trim(), category, link: safeLink(link) }));
    };
  }

  function close() {
    for (const { res } of clients) res.end();
    clients.clear();
  }
  return { router, notify, externalNotify, close };
}
