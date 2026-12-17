import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { httpError } from './http.js';
import { dayStart, shanghaiDay } from './shanghai.js';

export function globalSearch(db, raw) {
  const query = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
  if (!query) return { projects: [], todos: [], notifications: [], photos: [] };
  const needle = '%' + query.replace(/[!%_]/g, '!$&') + '%';
  const projects = db.prepare(`
    SELECT p.id,p.name AS title,p.type AS detail FROM test_projects p
    WHERE p.name LIKE ? ESCAPE '!' OR EXISTS (
      SELECT 1 FROM test_samples s WHERE s.projectId=p.id AND (s.model LIKE ? ESCAPE '!' OR s.sn LIKE ? ESCAPE '!')
    ) ORDER BY p.updatedAt DESC LIMIT 12
  `).all(needle, needle, needle).map(item => ({ ...item, link: '#/projects/' + item.id }));
  const todos = db.prepare("SELECT id,title,tag AS detail FROM todos WHERE deletedAt IS NULL AND title LIKE ? ESCAPE '!' ORDER BY completed,updatedAt DESC LIMIT 12")
    .all(needle).map(item => ({ ...item, link: '#/todos/' + item.id }));
  const notifications = db.prepare("SELECT id,title,category AS detail FROM notifications WHERE title LIKE ? ESCAPE '!' ORDER BY id DESC LIMIT 12")
    .all(needle).map(item => ({ ...item, link: '#/notifications/' + item.id }));
  const photos = db.prepare(`
    SELECT ph.id, ph.fileName AS title, ph.projectId,
      (p.name || CASE WHEN s.sn IS NOT NULL AND s.sn <> '' THEN ' · SN ' || s.sn WHEN s.model IS NOT NULL AND s.model <> '' THEN ' · ' || s.model ELSE '' END) AS detail
    FROM photos ph
    JOIN test_projects p ON p.id = ph.projectId
    LEFT JOIN test_samples s ON s.projectId = ph.projectId AND (s.sn LIKE ? ESCAPE '!' OR s.model LIKE ? ESCAPE '!')
    WHERE ph.fileName LIKE ? ESCAPE '!' OR s.id IS NOT NULL
    GROUP BY ph.id ORDER BY ph.createdAt DESC LIMIT 12
  `).all(needle, needle, needle).map(item => ({ ...item, link: '#/projects/' + item.projectId, thumb: '/api/projects/' + item.projectId + '/photos/' + item.id + '/thumbnail' }));
  return { projects, todos, notifications, photos };
}

export function getStats(db, now = Date.now()) {
  const monthStart = dayStart(shanghaiDay(now).slice(0, 7) + '-01');
  const { completed, averageDuration } = db.prepare(`
    SELECT count(*) AS completed, avg(actualEnd-actualStart) AS averageDuration
    FROM test_projects WHERE status='completed' AND deletedAt IS NULL AND actualEnd BETWEEN ? AND ?
  `).get(monthStart, now);
  const { running, abnormal } = db.prepare(`
    SELECT coalesce(sum(status IN ('running','abnormal')),0) AS running, coalesce(sum(status='abnormal'),0) AS abnormal FROM test_projects WHERE deletedAt IS NULL
  `).get();
  const { total, done } = db.prepare('SELECT count(*) AS total, coalesce(sum(completed),0) AS done FROM todos WHERE deletedAt IS NULL').get();
  const issueProjects = db.prepare(`
    SELECT p.id,p.name,count(*) AS count FROM issues i JOIN test_projects p ON p.id=i.projectId
    WHERE i.entryId IN (SELECT id FROM timeline_entries WHERE deletedAt IS NULL)
    GROUP BY p.id ORDER BY count DESC,p.name LIMIT 5
  `).all();
  const byType = db.prepare(`
    SELECT type, count(*) AS total, coalesce(sum(status='completed'),0) AS completed,
      coalesce(sum(status IN ('running','abnormal')),0) AS running
    FROM test_projects WHERE deletedAt IS NULL GROUP BY type ORDER BY total DESC
  `).all();
  const monthKeys = [];
  {
    const [year, month] = shanghaiDay(now).slice(0, 7).split('-').map(Number);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(year, month - 1 - i, 1));
      monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
  }
  const byMonth = monthKeys.map(key => ({ month: key, count: 0 }));
  for (const row of db.prepare("SELECT actualEnd FROM test_projects WHERE status='completed' AND deletedAt IS NULL AND actualEnd IS NOT NULL").all()) {
    const bucket = byMonth.find(item => item.month === shanghaiDay(row.actualEnd).slice(0, 7));
    if (bucket) bucket.count += 1;
  }
  const totalProjects = db.prepare('SELECT count(*) AS c FROM test_projects WHERE deletedAt IS NULL').get().c;
  const issueProjectCount = db.prepare('SELECT count(DISTINCT projectId) AS c FROM issues').get().c;
  const issueRate = totalProjects ? Math.round(issueProjectCount / totalProjects * 100) : 0;
  return { completed, running, abnormal, averageDuration, totalTodos: total, completedTodos: done, issueProjects, byType, byMonth, issueRate, totalProjects };
}

export function weeklyReport(db, now = Date.now()) {
  const day = shanghaiDay(now);
  const dow = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const start = dayStart(day) - dow * 86_400_000;
  const end = start + 7 * 86_400_000;
  const names = (rows) => rows.map(row => row.name);
  const completed = db.prepare("SELECT name FROM test_projects WHERE status='completed' AND deletedAt IS NULL AND actualEnd>=? AND actualEnd<? ORDER BY actualEnd").all(start, end);
  const started = db.prepare('SELECT name FROM test_projects WHERE deletedAt IS NULL AND actualStart>=? AND actualStart<? ORDER BY actualStart').all(start, end);
  const created = db.prepare('SELECT count(*) AS c FROM test_projects WHERE deletedAt IS NULL AND createdAt>=? AND createdAt<?').get(start, end).c;
  const runningRows = db.prepare("SELECT name, plannedEnd FROM test_projects WHERE status IN ('running','abnormal') AND deletedAt IS NULL ORDER BY plannedEnd").all();
  const overdue = runningRows.filter(row => row.plannedEnd != null && row.plannedEnd < now);
  const issuesOpened = db.prepare('SELECT count(*) AS c FROM issues WHERE createdAt>=? AND createdAt<?').get(start, end).c;
  const issuesClosed = db.prepare("SELECT count(*) AS c FROM issues WHERE status='closed' AND updatedAt>=? AND updatedAt<?").get(start, end).c;
  const todosDone = db.prepare('SELECT count(*) AS c FROM todos WHERE completed=1 AND deletedAt IS NULL AND updatedAt>=? AND updatedAt<?').get(start, end).c;
  const todosCreated = db.prepare('SELECT count(*) AS c FROM todos WHERE deletedAt IS NULL AND createdAt>=? AND createdAt<?').get(start, end).c;
  const fmtDay = (t) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).format(t);
  const lines = [
    `工作周报（${fmtDay(start)} – ${fmtDay(end - 1)}）`, '',
    `【试验】本周完成 ${completed.length} 项${completed.length ? '：' + names(completed).join('、') : ''}；新开始 ${started.length} 项${started.length ? '：' + names(started).join('、') : ''}；新建项目 ${created} 个。`,
    `【在途】当前进行中 ${runningRows.length} 项${overdue.length ? `，其中超计划 ${overdue.length} 项：${names(overdue).join('、')}` : ''}。`,
    `【异常】本周新增问题 ${issuesOpened} 条，关闭 ${issuesClosed} 条。`,
    `【待办】本周完成 ${todosDone} 条，新建 ${todosCreated} 条。`,
  ];
  return {
    start, end, completed: names(completed), started: names(started), created,
    running: runningRows.length, overdue: names(overdue), issuesOpened, issuesClosed,
    todosDone, todosCreated, text: lines.join('\n'),
  };
}

const dayMs = 86_400_000;
export function countdownDays(date, now = Date.now()) {
  return Math.round((dayStart(date) - dayStart(shanghaiDay(now))) / dayMs);
}
export function scanCountdowns({ settings, notify, now }) {
  for (const entry of settings.countdowns) {
    const days = countdownDays(entry.date, now);
    if (days !== 7 && days !== 1) continue;
    notify({
      title: `距离「${entry.name}」还有 ${days} 天`,
      body: '目标日期 ' + entry.date,
      category: 'system',
      link: '#/settings',
      key: `countdown:${entry.id}:${entry.date}:${days}`,
    });
  }
}

function pathValue(value, path) {
  if (typeof path !== 'string') return undefined;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}
function itboyReading(content, source) {
  // 中国天气网镜像（itboy）格式：data.wendu 当前温度、data.shidu 湿度、data.forecast[0] 今日预报。
  const data = content?.data;
  const value = Number.parseFloat(data?.wendu);
  if (!Number.isFinite(value)) throw httpError(502, '读数数据无效');
  const today = Array.isArray(data?.forecast) ? data.forecast[0] : null;
  const num = text => (typeof text === 'string' ? text.match(/-?\d+(?:\.\d+)?/)?.[0] : undefined);
  // 异常值拦截：镜像偶尔会吐错城/脏数据（上饶曾出现 29.4℃ 的假读数）。当前温度必须落在绝对合理区间，
  // 且与今日预报高低温不矛盾；不合规就整条丢弃，保留上一次的好缓存，不让假数据上屏。
  if (value < -35 || value > 45) throw httpError(502, '读数超出合理范围');
  if (today) {
    const lo = Number.parseFloat(num(today.low)), hi = Number.parseFloat(num(today.high));
    if (Number.isFinite(lo) && Number.isFinite(hi) && (value < lo - 6 || value > hi + 6)) throw httpError(502, '读数与今日预报不符');
  }
  let detail = '';
  if (today) {
    const low = num(today.low);
    const high = num(today.high);
    detail = [today.type, low !== undefined && high !== undefined ? `${low}~${high}℃` : ''].filter(Boolean).join(' ');
  }
  if (typeof data?.shidu === 'string' && data.shidu) detail += `${detail ? ' · ' : ''}湿度${data.shidu}`;
  const forecast = Array.isArray(data?.forecast) ? data.forecast.slice(0, 7).map(day => {
    const lo = num(day.low), hi = num(day.high);
    return {
      date: String(day.date || '').slice(0, 6),
      week: String(day.week || '').slice(0, 6),
      type: String(day.type || '').slice(0, 8),
      low: lo !== undefined ? Number.parseFloat(lo) : null,
      high: hi !== undefined ? Number.parseFloat(hi) : null,
    };
  }) : [];
  return {
    value, detail: detail.slice(0, 60), forecast,
    unit: '°C', detailUnit: '',
    source: String(source.source || '中国天气网').slice(0, 60),
    label: String(source.label || '').slice(0, 30),
    updatedAt: Date.now(),
  };
}

// Open-Meteo（2026-12-11 换源：中国天气网 itboy 镜像数据卡住数小时，温度停在中午）。
const WMO_TYPES = {0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'雾凇',51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',56:'冻雨',57:'冻雨',61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'冻雨',71:'小雪',73:'中雪',75:'大雪',77:'雪粒',80:'阵雨',81:'阵雨',82:'暴雨',85:'阵雪',86:'阵雪',95:'雷阵雨',96:'雷阵雨伴冰雹',99:'雷阵雨伴冰雹'};
function openMeteoReading(content, source) {
  const cur = content?.current, daily = content?.daily;
  const value = Number(cur?.temperature_2m);
  if (!Number.isFinite(value) || value < -35 || value > 45) throw httpError(502, '读数数据无效');
  const r1 = n => Math.round(n * 10) / 10;
  const lows = daily?.temperature_2m_min || [], highs = daily?.temperature_2m_max || [];
  const codes = daily?.weather_code || [], times = daily?.time || [], precip = daily?.precipitation_probability_max || [];
  let detail = WMO_TYPES[cur.weather_code] || '多云';
  if (Number.isFinite(lows[0]) && Number.isFinite(highs[0])) detail += ` ${Math.round(lows[0])}~${Math.round(highs[0])}℃`;
  if (Number.isFinite(cur.relative_humidity_2m)) detail += ` · 湿度${Math.round(cur.relative_humidity_2m)}%`;
  const weeks = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
  const forecast = times.slice(0, 7).map((t, i) => {
    const d = new Date(t + 'T12:00:00+08:00');
    return {
      date: `${d.getDate()}日`, week: weeks[d.getDay()],
      type: WMO_TYPES[codes[i]] || '多云',
      precip: Number.isFinite(precip[i]) ? Math.round(precip[i]) : null,
      low: Number.isFinite(lows[i]) ? Math.round(lows[i]) : null,
      high: Number.isFinite(highs[i]) ? Math.round(highs[i]) : null,
    };
  });
  const hourly = [];
  const hTimes = content?.hourly?.time || [], hTemps = content?.hourly?.temperature_2m || [], hCodes = content?.hourly?.weather_code || [];
  const nowHour = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 13);
  let start = hTimes.findIndex(t => t.slice(0, 13) >= nowHour); if (start < 0) start = 0;
  for (let i = start; i < Math.min(start + 8, hTimes.length); i++) {
    hourly.push({ hour: Number(hTimes[i].slice(11, 13)), temp: Number.isFinite(hTemps[i]) ? Math.round(hTemps[i]) : null, type: WMO_TYPES[hCodes[i]] || '多云' });
  }
  return {
    value: r1(value), detail: detail.slice(0, 60), forecast, hourly,
    feels: Number.isFinite(cur.apparent_temperature) ? Math.round(cur.apparent_temperature) : null,
    condition: WMO_TYPES[cur.weather_code] || '多云',
    unit: '°C', detailUnit: '',
    source: String(source.source || 'Open-Meteo').slice(0, 60),
    label: String(source.label || '').slice(0, 30),
    updatedAt: Date.now(),
  };
}

export function dashboardReadings({ db, sourcesPath, readPublicFeed }) {
  const cache = db.prepare('SELECT value FROM settings WHERE key=?');
  const write = db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const types = ['weather', 'weather2'];
  const readings = () => Object.fromEntries(types.map(type => [type, JSON.parse(cache.get('reading:' + type)?.value ?? 'null')]));
  async function refresh() {
    let sources;
    try { sources = JSON.parse(await readFile(sourcesPath, 'utf8')); } catch { return; }
    await Promise.allSettled(types.map(async type => {
      const source = sources?.[type];
      if (!source?.url) return;
      if (source.provider !== 'itboy' && source.provider !== 'openmeteo' && typeof source.fields?.value !== 'string') return;
      const body = await readPublicFeed(source.url, { accept: 'application/json', maxBytes: 64 * 1024, timeoutMs: 8000 });
      const content = JSON.parse(body);
      if (source.provider === 'itboy') {
        write.run('reading:' + type, JSON.stringify(itboyReading(content, source)));
        return;
      }
      if (source.provider === 'openmeteo') {
        write.run('reading:' + type, JSON.stringify(openMeteoReading(content, source)));
        return;
      }
      const value = pathValue(content, source.fields.value);
      const detail = pathValue(content, source.fields.detail);
      if (!Number.isFinite(value)) throw httpError(502, '读数数据无效');
      write.run('reading:' + type, JSON.stringify({
        value, detail: typeof detail === 'number' || typeof detail === 'string' ? String(detail).slice(0, 60) : '',
        unit: String(source.unit || '').slice(0, 30), detailUnit: String(source.detailUnit || '').slice(0, 30),
        source: String(source.source || '').slice(0, 60), label: String(source.label || '').slice(0, 30), updatedAt: Date.now(),
      }));
    }));
  }
  return { readings, refresh };
}

async function directoryBytes(path) {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(child);
    else if (entry.isFile()) total += (await info(child))?.size ?? 0;
  }
  return total;
}
async function info(path) {
  try { return await stat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}
export async function storageUsage(db, dataDir) {
  const [main, wal, photoBytes] = await Promise.all([
    info(join(dataDir, 'workbench.sqlite')), info(join(dataDir, 'workbench.sqlite-wal')), directoryBytes(join(dataDir, 'photos')),
  ]);
  const { projects, photos } = db.prepare('SELECT (SELECT count(*) FROM test_projects) AS projects, (SELECT count(*) FROM photos) AS photos').get();
  return { databaseBytes: (main?.size ?? 0) + (wal?.size ?? 0), photoBytes, projects, photos };
}
