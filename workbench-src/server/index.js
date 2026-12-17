import express from 'express';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { mkdtemp, rm as rmPath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { resolve } from 'node:path';
import { config, initializeSources } from './config.js';
import { openDatabase } from './database.js';
import { createAuth, initializeAdmin } from './auth.js';
import { httpError, sameOrigin } from './http.js';
import { createSettings } from './settings.js';
import { createNotifications } from './notifications.js';
import { backup, createAutoBackup } from './backup.js';
import { recordAudit, listAudit } from './audit.js';
import { shanghaiDay } from './shanghai.js';
import * as projects from './projects/index.js';
import * as productivity from './productivity/index.js';
import { createPush } from './push.js';
import { dashboardReadings, getStats, globalSearch, scanCountdowns, storageUsage, weeklyReport } from './dashboard.js';
import { createChatRoom } from './chatroom/chat.mjs';

const db = openDatabase(config);
initializeSources();
await initializeAdmin(db);
const loginTime = new Intl.DateTimeFormat('zh-CN', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Shanghai' });
const auth = createAuth(db, config.secureCookie, ({ now, ip, knownDevice }) => {
  if (knownDevice) return;
  notifications.notify({
    title: '新设备登录工作台',
    body: `${loginTime.format(now)}，IP ${ip}。如非本人操作，请尽快修改密码并在设置中结束其他会话。`,
    category: 'system', link: '#/settings',
  });
});
const { router: settingsRouter, getSettings, validateToken } = createSettings(db, scanReminders);
const push = createPush({ db, getSettings, subject: config.webPushSubject });
const notifications = createNotifications(db, auth.session, { getSettings, onCreated: push.enqueue });
const refreshNews = productivity.createNewsRefresher({ db, sourcesPath: config.sourcesPath, env: process.env });
const dashboard = dashboardReadings({ db, sourcesPath: config.dashboardSourcesPath, readPublicFeed: productivity.readPublicFeed });
const externalNews = productivity.externalNews(db);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.proxyHops || false);
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
// 铭牌 OCR：需要接收照片 base64，单独放宽体积上限，注册在全局解析器之前。
app.post('/api/ocr/nameplate', sameOrigin, express.json({ limit: '12mb' }), auth.requireAuth, async (req, res) => {
  const match = typeof req.body?.image === 'string' && /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(req.body.image);
  if (!match) throw httpError(400, '请上传 JPG/PNG/WebP 照片');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 9 * 1024 * 1024) throw httpError(400, '照片大小无效');
  const dir = await mkdtemp(joinPath(tmpdir(), 'ocr-'));
  try {
    const file = joinPath(dir, `nameplate.${match[1] === 'jpeg' ? 'jpg' : match[1]}`);
    await writeFile(file, buffer);
    const { stdout } = await execFileAsync('tesseract', [file, 'stdout', '-l', 'chi_sim+eng', '--psm', '6'], { timeout: 30_000, maxBuffer: 1024 * 1024 });
    const text = stdout.replace(/\s+/g, ' ').trim().slice(0, 2000);
    const sn = /SN[:：]?\s*([A-Za-z0-9-]{6,})/i.exec(text)?.[1] || /\b([A-Z0-9]{12,})\b/.exec(text)?.[1] || '';
    const model = (/(?:型号|Model)[:：]?\s*([A-Za-z0-9][A-Za-z0-9.\- ]{1,28})/i.exec(text)?.[1]?.trim()
      || /\b([A-Z]{1,4}-?\d{2,4}[A-Z0-9.\-]*)\b/.exec(text)?.[1] || '').split(/\s+(?:SN|S\/N|Rated|Power)\b/i)[0].trim().slice(0, 40);
    recordAudit(db, '工作台', '铭牌识别', model, sn);
    res.json({ text, model, sn });
  } catch (error) {
    if (error.code === 'ENOENT') throw httpError(503, '服务器尚未安装 OCR 组件');
    if (error.status) throw error;
    throw httpError(502, '识别失败，请换一张更清晰的照片');
  } finally {
    await rmPath(dir, { recursive: true, force: true });
  }
});
app.use('/api', sameOrigin, express.json({ limit: '256kb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true }));
// 整合的 MuseChat 聊天室：自有口令/身份鉴权，不走工作台登录；挂在 /roomchat 前缀下。
const chatRoom = createChatRoom({
  dataDir: config.chatDataDir,
  roomCode: config.chatRoomCode,
  memberKeys: config.chatMemberKeys,
  basePath: config.chatBasePath,
  cookieSecure: config.secureCookie,
  onChatNotify: (m) => {
    const preview = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 90) || (m.attachments?.length ? '发来附件' : '新消息');
    // 聊天室消息单独走推送，不进工作台通知中心（用户 2026-12-03 要求分开）。
    push.enqueue({
      id: `chat-${m.id}`,
      title: m.dmTo ? `聊天室私聊 · ${m.author}` : `聊天室 · ${m.author}`,
      body: preview,
      category: 'agent',
      link: '#/roomchat/mid/' + m.id,
      silent: 0,
    });
  },
});
app.use(config.chatBasePath, (req, res, next) => {
  // 无尾斜杠访问时跳到带斜杠地址，保证聊天室前端的相对路径资源解析正确。
  if (req.originalUrl === config.chatBasePath) return res.redirect(config.chatBasePath + '/');
  next();
}, chatRoom);
app.use('/api/auth', auth.router);
app.post('/api/integrations/notify', notifications.externalNotify(validateToken));
app.post('/api/integrations/news', (req, _res, next) => {
  if (!validateToken(req.get('X-Notify-Token'))) throw httpError(401, '推送令牌无效');
  next();
}, externalNews);
// 智能体桥：聊天室里的智能体凭推送令牌读取工作台数据、创建待办（X-Notify-Token）。
const bridgeGuard = (req, _res, next) => {
  if (!validateToken(req.get('X-Notify-Token'))) throw httpError(401, '推送令牌无效');
  next();
};
const fmtBridgeTime = (ts) => ts == null ? null : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(ts);
app.get('/api/integrations/workbench', bridgeGuard, (_req, res) => {
  const now = Date.now();
  const projects = db.prepare('SELECT id, name, type, status, plannedStart, plannedEnd, actualStart, actualEnd FROM test_projects WHERE deletedAt IS NULL ORDER BY id DESC LIMIT 60').all()
    .map((p) => ({ ...p, plannedStartText: fmtBridgeTime(p.plannedStart), plannedEndText: fmtBridgeTime(p.plannedEnd), actualStartText: fmtBridgeTime(p.actualStart), actualEndText: fmtBridgeTime(p.actualEnd), remainingMinutes: p.plannedEnd != null && p.actualEnd == null ? Math.round((p.plannedEnd - now) / 60000) : null }));
  const todos = db.prepare('SELECT id, title, notes, dueAt, priority, tag FROM todos WHERE completed=0 AND deletedAt IS NULL ORDER BY dueAt IS NULL, dueAt, id LIMIT 100').all()
    .map((t) => ({ ...t, dueText: fmtBridgeTime(t.dueAt) }));
  res.json({ now, projects, todos });
});
app.post('/api/integrations/todos', bridgeGuard, (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 200);
  if (!title) throw httpError(400, '待办标题不能为空');
  let dueAt = null;
  if (req.body?.dueAt != null) {
    const parsed = typeof req.body.dueAt === 'number' ? req.body.dueAt : Date.parse(req.body.dueAt);
    if (Number.isFinite(parsed)) dueAt = parsed;
  }
  const priority = ['high', 'medium', 'low'].includes(req.body?.priority) ? req.body.priority : 'medium';
  const notes = String(req.body?.notes || '').slice(0, 1000);
  const now = Date.now();
  const info = db.prepare("INSERT INTO todos (title, notes, dueAt, priority, tag, completed, createdAt, updatedAt, repeatRule, repeatAnchor, sortOrder, demo) VALUES (?,?,?,?,?,0,?,?,'none',NULL,COALESCE((SELECT MAX(sortOrder) FROM todos), 0) + 1,0)").run(title, notes, dueAt, priority, '智能体', now, now);
  recordAudit(db, '智能体桥', '创建待办', title, `截止 ${fmtBridgeTime(dueAt) || '无'}`);
  scanReminders();
  res.status(201).json({ id: Number(info.lastInsertRowid), title, dueAt, dueText: fmtBridgeTime(dueAt), priority });
});
app.use('/api', auth.requireAuth);

function scanReminders() {
  const args = { db, settings: getSettings(), notify: notifications.notify, now: Date.now() };
  for (const scan of [projects.scanProjectReminders, productivity.scanTodoReminders, scanCountdowns]) {
    try {
      scan(args);
    } catch (error) {
      console.error('提醒扫描失败', error);
    }
  }
}

app.use('/api/settings', settingsRouter);
app.get('/api/settings/backup', (_req, res) => {
  const run = () => backup({ db, dataDir: config.dataDir, sourcesPath: config.sourcesPath, dashboardSourcesPath: config.dashboardSourcesPath }, res);
  return projects.withProjectPhotoLease(config.dataDir, run);
});
app.get('/api/settings/storage', async (_req, res) => res.json(await storageUsage(db, config.dataDir)));
app.post('/api/settings/storage/reap', async (_req, res) => res.json(await projects.reapDeletedPhotoFiles(db, config.dataDir)));
app.get('/api/search', (req, res) => res.json({
  ...globalSearch(db, req.query.q),
  chat: chatRoom?.searchMessages?.(String(req.query.q ?? '')) ?? [],
}));
app.get('/api/integrations/selftest', auth.requireAuth, (req, res) => {
  res.json({
    configured: Boolean(db.prepare("SELECT value FROM settings WHERE key='notifyTokenHash'").get()),
    endpoint: `https://${req.get('host')}/api/integrations/todos`,
    notifyEndpoint: `https://${req.get('host')}/api/integrations/notify`,
    header: 'X-Notify-Token',
    bodyExample: { title: '要做的事', dueAt: '2026-12-05T17:00:00+08:00', priority: 'medium' },
  });
});
app.get('/api/stats', (_req, res) => res.json(getStats(db)));
app.get('/api/dashboard/readings', (_req, res) => res.json(dashboard.readings()));
app.use('/api/push', push.router);
app.get('/api/chat-unread', (_req, res) => res.json({ count: chatRoom.unreadCountFor('我') }));
app.get('/api/audit', (req, res) => res.json(listAudit(db, req.query.limit)));
app.get('/api/reports/weekly', (_req, res) => res.json(weeklyReport(db)));
app.use('/api/notifications', notifications.router);
app.use('/api/projects', projects.projectsRouter({
  db, dataDir: config.dataDir, getSettings, onChange: scanReminders,
  onEvent: ({ kind, project, entry }) => {
    if (kind === 'completed') chatRoom.postSystem(`试验「${project.name}」已结束，结论小结已自动生成。`);
    else if (kind === 'abnormal') chatRoom.postSystem(`试验「${project.name}」出现异常：${String(entry?.content || '').slice(0, 80)}`);
  },
}));
app.use('/api/todos', productivity.todosRouter({ db, onChange: scanReminders }));
app.use('/api/notes', productivity.notesRouter({ db }));
app.use('/api/news', productivity.newsRouter({ db, refreshNews, sourcesPath: config.sourcesPath }));
app.use('/api/agent', productivity.agentRouter({ db, onChange: scanReminders }));
app.use('/api', () => { throw httpError(404, '接口不存在'); });

if (existsSync(resolve(config.webDir, 'index.html'))) {
  app.get('/sw.js', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(resolve(config.webDir,'sw.js')));
  app.use(express.static(config.webDir));
  app.get('/', (_req, res) => res.sendFile(resolve(config.webDir, 'index.html')));
} else {
  app.get('/', (_req, res) => res.status(503).type('text').send('请先运行 npm run build，或启动 npm run dev:web。'));
}

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  if (status >= 500) console.error(error);
  const translated = error.type === 'entity.parse.failed' ? '请求内容须为有效 JSON'
    : error.type === 'entity.too.large' ? '请求内容超出大小限制' : error.message;
  res.status(status).json({ error: status === 500 ? '服务器操作失败，请查看服务日志' : translated });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`个人工作台已监听 http://${config.host}:${server.address().port}`);
});
scanReminders();
const reminderTimer = setInterval(() => {
  scanReminders();
  auth.cleanup();
}, 60_000);

function runNewsRefresh() {
  return Promise.allSettled([refreshNews(), dashboard.refresh()]).then(results => {
    for (const result of results) if (result.status === 'rejected') console.warn('外部读数刷新失败', result.reason?.message);
  });
}

// 每日晨报（08:30 后触发一次，通知 key 保证每天只发一条）与每日自动备份（03:00 后触发，保留 7 天）。
const briefClock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function dailyJobs() {
  const now = Date.now();
  const hm = briefClock.format(now);
  const day = shanghaiDay(now);
  const settings = getSettings();
  if (settings.morningBriefEnabled && hm >= '08:30') {
    const dayStartTs = Date.parse(day + 'T00:00:00+08:00');
    const dayEndTs = dayStartTs + 86_400_000;
    const ending = db.prepare("SELECT name FROM test_projects WHERE status IN ('running','abnormal') AND deletedAt IS NULL AND plannedEnd>=? AND plannedEnd<? ORDER BY plannedEnd").all(dayStartTs, dayEndTs);
    const starting = db.prepare("SELECT name FROM test_projects WHERE status='pending' AND deletedAt IS NULL AND plannedStart>=? AND plannedStart<? ORDER BY plannedStart").all(dayStartTs, dayEndTs);
    const overdueTodos = db.prepare('SELECT title FROM todos WHERE completed=0 AND deletedAt IS NULL AND dueAt IS NOT NULL AND dueAt<? ORDER BY dueAt LIMIT 5').all(dayStartTs);
    const dueToday = db.prepare('SELECT title FROM todos WHERE completed=0 AND deletedAt IS NULL AND dueAt>=? AND dueAt<? ORDER BY dueAt LIMIT 5').all(dayStartTs, dayEndTs);
    const runningCount = db.prepare("SELECT count(*) AS c FROM test_projects WHERE status IN ('running','abnormal') AND deletedAt IS NULL").get().c;
    const lines = [
      `进行中试验 ${runningCount} 个。`,
      ending.length ? `今天结束：${ending.map((p) => p.name).join('、')}。` : '今天没有试验结束。',
      starting.length ? `今天开始：${starting.map((p) => p.name).join('、')}。` : '',
      overdueTodos.length ? `已逾期待办：${overdueTodos.map((t) => t.title).join('、')}。` : '',
      dueToday.length ? `今天到期待办：${dueToday.map((t) => t.title).join('、')}。` : '',
    ].filter(Boolean).join('\n');
    notifications.notify({ key: `brief:${day}`, title: '今日晨报', body: lines, category: 'system', link: '#/' });
  }
  if (hm >= '03:00') {
    const row = db.prepare("SELECT value FROM settings WHERE key='autoBackupDay'").get();
    if (!row || JSON.parse(row.value) !== day) {
      createAutoBackup({ db, dataDir: config.dataDir, stamp: day })
        .then(() => db.prepare("INSERT INTO settings VALUES ('autoBackupDay',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(day)))
        .catch((error) => console.warn('自动备份失败', error.message));
    }
  }
}
const dailyTimer = setInterval(dailyJobs, 60_000);
dailyJobs();

const newsTimer = config.newsEnabled ? setInterval(runNewsRefresh, config.newsIntervalMs) : null;
if (newsTimer) runNewsRefresh();

function shutdown() {
  chatRoom.dispose();
  clearInterval(reminderTimer);
  clearInterval(dailyTimer);
  clearInterval(newsTimer);
  notifications.close();
  server.close(async () => {
    await push.idle();
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
