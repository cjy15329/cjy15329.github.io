import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { createNewsRefresher, setupProductivity } from '../server/productivity/index.js';
import { checkV2Projects } from './v2-project-check.mjs';
import { checkV2Push } from './v2-push-check.mjs';
import { shanghaiDay } from '../server/shanghai.js';

const require = createRequire(import.meta.url);
// 通过 ExcelJS 自带的 ZIP 解包器读取备份，不依赖操作系统的解压命令。
const unzipper = createRequire(require.resolve('exceljs'))('unzipper');
const root = fileURLToPath(new URL('../', import.meta.url));
const username = 'smoke-check';
const password = 'smoke-password-only';
const changedPassword = 'smoke-password-changed';

async function withTimeout(promise, milliseconds, label) {
  let timeout;
  try {
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`${label}超时`)), milliseconds);
    });
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer({ dataDir, sourcesPath, seed }) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: '0', TRUST_PROXY_HOPS: '0', COOKIE_SECURE: '0',
      DATA_DIR: dataDir, NEWS_ENABLED: '0', NEWS_SOURCES_PATH: sourcesPath,
      SEED_DEMO: seed ? '1' : '0', ADMIN_USERNAME: '', ADMIN_PASSWORD: '',
      AGENT_API_BASE: '', AGENT_API_KEY: '', AGENT_MODEL: '',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let output = '';
  let cookie = '';
  async function stop() {
    if (child.exitCode != null || child.signalCode != null || !child.pid) return;
    child.kill();
    await withTimeout(exited, 12_000, '停止临时服务');
  }
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const readiness = new Promise((resolve, reject) => {
    let startup = '';
    child.stdout.on('data', chunk => {
      startup += chunk.toString();
      const match = startup.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`临时服务提前退出（${code}）\n${output}`)));
  });

  try {
    const origin = await withTimeout(readiness, 20_000, '启动临时服务');
    async function request(path, { method = 'GET', body, status = 200, authenticated = true, headers = {} } = {}) {
      if (authenticated && cookie) headers = { ...headers, Cookie: cookie };
      if (body !== undefined && !(body instanceof FormData)) {
        headers = { ...headers, 'Content-Type': 'application/json' };
        body = JSON.stringify(body);
      }
      const response = await fetch(origin + path, { method, headers, body, signal: AbortSignal.timeout(15_000) });
      if (![].concat(status).includes(response.status)) {
        assert.fail(`${method} ${path} 返回 HTTP ${response.status}，预期 ${status}\n${await response.text()}\n${output}`);
      }
      return response;
    }
    async function signIn(path, secret = password) {
      // 登录已改为只输密码；仅初始化（setup）时仍可显式带上内部用户名。
      const body = path.endsWith('/setup') ? { username, password: secret } : { password: secret };
      const response = await request(path, { method: 'POST', body });
      const setCookie = response.headers.get('set-cookie');
      assert.match(setCookie || '', /HttpOnly/i);
      assert.match(setCookie, /SameSite=Strict/i);
      cookie = setCookie.split(';')[0];
      assert.equal((await response.json()).username, username);
    }
    return { origin, request, stop, signIn, getCookie: () => cookie };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function openStream(server, id) {
  const abort = new AbortController();
  const headers = { Cookie: server.getCookie() };
  if (id !== undefined) headers['Last-Event-ID'] = String(id);
  const response = await fetch(server.origin + '/api/notifications/stream', {
    headers,
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(100_000)]),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = '';

  async function match(predicate) {
    while (true) {
      const delimiter = buffered.indexOf('\n\n');
      if (delimiter < 0) {
        const { done, value } = await reader.read();
        if (done) throw new Error('SSE 连接在收到预期事件前关闭');
        buffered += value;
        continue;
      }
      const lines = buffered.slice(0, delimiter).split('\n');
      buffered = buffered.slice(delimiter + 2);
      const event = lines.find(line => line.startsWith('event: '))?.slice(7);
      const data = lines.find(line => line.startsWith('data: '))?.slice(6);
      if (!event || !data) continue;
      const entry = { event, data: JSON.parse(data) };
      if (predicate(entry)) return entry.data;
    }
  }
  return {
    waitFor: (predicate, milliseconds = 12_000) => withTimeout(match(predicate), milliseconds, '等待实时通知'),
    close: () => abort.abort(),
  };
}

async function responseJson(server, path, options) {
  return (await server.request(path, options)).json();
}

async function responseBytes(server, path, options) {
  return Buffer.from(await (await server.request(path, options)).arrayBuffer());
}

async function zipEntry(zip, path) {
  const entry = zip.files.find(file => file.path === path && file.type === 'File');
  assert.ok(entry, `ZIP 含 ${path}`);
  return entry.buffer();
}

async function verifyNewsCache(directory) {
  const db = new Database(':memory:');
  try {
    setupProductivity(db);
    const sourcesPath = join(directory, 'mock-feeds.json');
    const rss = 'https://example.invalid/feed.xml';
    const json = 'https://example.invalid/feed.json';
    await writeFile(sourcesPath, JSON.stringify([
      { id: 'rss', name: '示例 RSS', category: 'ai', format: 'rss', url: rss },
      { id: 'json', name: '示例 JSON', category: 'github', format: 'json', url: json,
        itemsPath: 'data.entries', fields: { title: 'name', url: 'href', publishedAt: 'date' } },
    ]));
    let failRss = false;
    const fetchImpl = async (url) => {
      if (url === rss) {
        if (failRss) return new Response('', { status: 503 });
        return new Response('<rss version="2.0"><channel><item><title>模型 &amp; 实验</title><link>https://example.invalid/article</link><description><![CDATA[<p>简述</p>]]></description><pubDate>Thu, 03 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>');
      }
      assert.equal(url, json);
      return Response.json({ data: { entries: [{ name: '项目仓库', href: 'https://example.invalid/code', date: 1_797_000_000_000 }] } });
    };
    const refresh = createNewsRefresher({ db, sourcesPath, fetchImpl });
    assert.deepEqual(await refresh(), { succeeded: 2, failed: 0 });
    failRss = true;
    assert.deepEqual(await refresh(), { succeeded: 1, failed: 1 });
    assert.equal(db.prepare('SELECT count(*) AS total FROM news_items').get().total, 2);
    assert.deepEqual(db.prepare("SELECT title, summary FROM news_items WHERE category='ai'").get(), {
      title: '模型 & 实验', summary: '简述',
    });
    console.log('✓ RSS、JSON、缓存去重与源失效回退');
  } finally {
    db.close();
  }
}

async function smoke() {
  const temp = await mkdtemp(join(tmpdir(), 'workbench-smoke-'));
  let server;
  let restored;
  let stream;
  try {
    await verifyNewsCache(temp);
    await checkV2Push(join(temp,'push'));
    const sourcesPath = join(temp, 'news.json');
    await writeFile(sourcesPath, '[]');
    server = await startServer({ dataDir: join(temp, 'live'), sourcesPath, seed: true });
    assert.equal((await responseJson(server, '/api/health')).ok, true);
    assert.equal((await responseJson(server, '/api/auth/session')).needsSetup, true);
    await server.request('/api/projects', { status: 401 });
    await server.signIn('/api/auth/setup');
    await server.request('/api/auth/setup', { method: 'POST', status: 409, body: { username, password } });
    await server.request('/api/auth/logout', { method: 'POST', status: 204 });
    await server.signIn('/api/auth/login');
    const demos = await responseJson(server, '/api/projects');
    assert.equal(demos.filter(project => project.demo).length, 2);
    console.log('✓ 首次初始化、会话 Cookie、鉴权、退出登录与演示试验');

    const projectsPath = '/api/projects';
    assert.ok((await responseJson(server, `${projectsPath}/types`)).includes('干热工作'));
    const now = Date.now();
    const project = await responseJson(server, projectsPath, { method: 'POST', status: 201, body: {
      name: '冒烟干热工作试验', type: '干热工作', condition: '55℃ · 24 h',
      criterion: '按示例要求检查', plannedStart: now - 30_000, plannedEnd: now + 7_200_000,
      samples: [{ model: '示例甲', sn: 'SMOKE-01' }, { model: '示例乙', sn: 'SMOKE-02' }],
    } });
    const path = `${projectsPath}/${project.id}`;
    assert.equal((await responseJson(server, `${path}/start`, { method: 'POST', body: {} })).status, 'running');
    for (const [type, content] of [['inspection', '已巡检'], ['note', '环境温度正常']]) {
      await responseJson(server, `${path}/timeline`, { method: 'POST', status: 201, body: { type, content } });
    }
    const photoBytes = await sharp({ create: { width: 1000, height: 500, channels: 3, background: '#3d6a96' } }).png().toBuffer();
    const form = new FormData();
    form.set('type', 'abnormal');
    form.set('content', '样品出现例行复测异常');
    form.set('markAbnormal', 'true');
    form.set('severity', 'serious');
    form.set('affectsConclusion', 'true');
    form.set('photos', new Blob([photoBytes], { type: 'image/png' }), '异常照片.png');
    await responseJson(server, `${path}/timeline`, { method: 'POST', status: 201, body: form });
    const detail = await responseJson(server, path);
    assert.equal(detail.status, 'abnormal');
    assert.deepEqual(detail.samples.map(sample => sample.sn), ['SMOKE-01', 'SMOKE-02']);
    assert.equal(detail.timeline.length, 4);
    assert.equal(detail.issues[0].severity, 'serious');
    assert.equal(detail.issues[0].affectsConclusion, true);
    const [photo] = detail.photos;
    assert.equal(photo.fileName, '异常照片.png');
    await server.request(photo.originalUrl, { status: 401, authenticated: false });
    assert.deepEqual(await responseBytes(server, photo.originalUrl), photoBytes);
    const thumbnail = await sharp(await responseBytes(server, photo.thumbnailUrl)).metadata();
    assert.equal(thumbnail.format, 'webp');
    assert.equal(thumbnail.width, 720);
    const issuePath = `${path}/issues/${detail.issues[0].id}`;
    await responseJson(server, issuePath, { method: 'PATCH', body: { status: 'working', handling: '安排重新测试' } });
    assert.equal((await responseJson(server, path)).issues[0].status, 'working');
    console.log('✓ 试验样品、开始、三条时间轴记录、问题与原图缩略图');

    stream = await openStream(server);
    await stream.waitFor(event => event.event === 'ready');
    const plannedEnd = Date.now() + 60_000;
    await responseJson(server, path, { method: 'PATCH', body: { plannedEnd } });
    const reminder = await stream.waitFor(event => event.event === 'notification'
      && event.data.item.category === 'test' && event.data.item.link === `#/projects/${project.id}`);
    assert.ok(reminder.item.createdAt < plannedEnd);
    assert.ok((await responseJson(server, '/api/notifications?category=test')).items.some(item => item.id === reminder.item.id));

    const todo = await responseJson(server, '/api/todos', { method: 'POST', status: 201, body: {
      title: '复查箱温', dueAt: Date.now() + 20_000, priority: 'high', tag: '试验室',
    } });
    await stream.waitFor(event => event.event === 'notification' && event.data.item.category === 'todo'
      && event.data.item.title.includes(todo.title));
    assert.equal((await responseJson(server, `/api/todos/${todo.id}`, { method: 'PATCH', body: { completed: true } })).completed, true);
    const chat = await responseJson(server, '/api/agent/chat', { method: 'POST', status: 201, body: { message: '现在的试验倒计时' } });
    assert.ok(chat.assistant.content.includes(project.name));
    assert.equal((await responseJson(server, '/api/agent/history')).length, 2);

    const { token } = await responseJson(server, '/api/settings/notify-token', { method: 'POST' });
    const integration = '/api/integrations/notify';
    const push = { title: '冒烟智能体通知', body: '外部消息到达', category: 'agent', link: '#/agent' };
    await server.request(integration, { method: 'POST', status: 401, body: push, authenticated: false });
    const pushed = await responseJson(server, integration, {
      method: 'POST', status: 201, body: push, authenticated: false, headers: { 'X-Notify-Token': token },
    });
    assert.equal((await stream.waitFor(event => event.event === 'notification'
      && event.data.item.id === pushed.id)).item.title, push.title);
    stream.close();
    const replay = await responseJson(server, integration, {
      method: 'POST', status: 201, body: { ...push, title: '断开期间的通知' },
      authenticated: false, headers: { 'X-Notify-Token': token },
    });
    stream = await openStream(server, pushed.id);
    assert.equal((await stream.waitFor(event => event.event === 'notification')).item.id, replay.id);
    assert.ok((await responseJson(server, '/api/notifications/unread')).unread > 0);
    assert.equal((await responseJson(server, '/api/notifications/read-all', { method: 'PATCH' })).unread, 0);
    assert.equal((await stream.waitFor(event => event.event === 'state')).unread, 0);
    stream.close();
    stream = undefined;
    console.log('✓ 结束提前提醒、待办提醒、真实倒计时、独立令牌推送、SSE 重连与已读');

    assert.equal((await responseJson(server, `${path}/end`, { method: 'POST', body: {} })).status, 'completed');
    const structured = await responseJson(server, `${path}/export/json`);
    assert.ok(JSON.stringify(structured).includes('SMOKE-02'));
    assert.ok(JSON.stringify(structured).includes('异常照片.png'));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await responseBytes(server, `${path}/export/xlsx`));
    const cells = [];
    workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => cells.push(cell.text))));
    for (const value of [project.name, 'SMOKE-01', 'SMOKE-02', '样品出现例行复测异常', '异常照片.png']) {
      assert.ok(cells.some(cell => cell.includes(value)), `Excel 含 ${value}`);
    }
    const projectArchive = await unzipper.Open.buffer(await responseBytes(server, `${path}/export/zip`));
    assert.ok(projectArchive.files.some(file => file.path.endsWith('.xlsx')));
    assert.deepEqual(await zipEntry(projectArchive, photo.archivePath), photoBytes);
    console.log('✓ 结束试验、结构化 JSON、真正的 Excel 工作簿与照片 ZIP');

    await server.request('/api/auth/password', {
      method: 'PATCH', status: 204, body: { currentPassword: password, newPassword: changedPassword },
    });
    await server.request('/api/auth/logout', { method: 'POST', status: 204 });
    await server.request('/api/auth/login', { method: 'POST', status: 401, body: { password } });
    await server.signIn('/api/auth/login', changedPassword);
    for (let attempts = 1; attempts <= 5; attempts++) {
      await server.request('/api/auth/login', {
        method: 'POST', status: attempts < 5 ? 401 : 429, body: { password: 'wrong-test-password' },
      });
    }
    await server.request('/api/auth/login', { method: 'POST', status: 429, body: { password: changedPassword } });
    console.log('✓ 修改密码与连续登录失败限流');

    const archive = await unzipper.Open.buffer(await responseBytes(server, '/api/settings/backup'));
    const restoreDir = join(temp, 'restored');
    await mkdir(restoreDir);
    const thumbnailPath = photo.archivePath.replace(/\.png$/, '.thumb.webp');
    for (const entry of ['workbench.sqlite', photo.archivePath, thumbnailPath, 'config/news-sources.json']) {
      const target = join(restoreDir, entry);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await zipEntry(archive, entry));
    }
    await server.stop();
    restored = await startServer({ dataDir: restoreDir, sourcesPath: join(restoreDir, 'config/news-sources.json'), seed: false });
    const unauthenticated = await fetch(restored.origin + '/api/auth/session', { headers: { Cookie: server.getCookie() } });
    assert.deepEqual(await unauthenticated.json(), { user: null, needsSetup: false });
    await restored.signIn('/api/auth/login', changedPassword);
    const restoredProjects = await responseJson(restored, projectsPath);
    assert.equal(restoredProjects.length, 1);
    assert.equal(restoredProjects[0].id, project.id);
    assert.equal(restoredProjects[0].status, 'completed');
    assert.deepEqual(await responseBytes(restored, photo.originalUrl), photoBytes);
    assert.equal((await sharp(await responseBytes(restored, photo.thumbnailUrl)).metadata()).width, 720);
    assert.deepEqual((await responseJson(restored, '/api/todos')).map(item => item.id), [todo.id]);
    assert.equal((await responseJson(restored, '/api/agent/history')).length, 2);
    console.log('✓ 全量备份恢复原图、缩略图、编辑与历史，关闭演示后仅保留实际记录');
    assert.ok((await responseJson(restored,'/api/search?q=SMOKE-02')).projects.some(item => item.id === project.id));
    assert.equal((await responseJson(restored,'/api/stats')).completed,1);
    assert.ok((await responseJson(restored,'/api/settings/storage')).photoBytes >= photoBytes.length);
    const tomorrow = shanghaiDay(Date.now()+86_400_000);
    const nextWeek = shanghaiDay(Date.now()+7*86_400_000);
    const reminderOptions = { method:'PATCH', body:{ countdowns:[
      { id:'verify-countdown',name:'核验截止',date:tomorrow },
      { id:'verify-countdown-week',name:'核验周计划',date:nextWeek },
    ] } };
    await responseJson(restored,'/api/settings',reminderOptions);
    await responseJson(restored,'/api/settings',reminderOptions);
    const upcoming = (await responseJson(restored,'/api/notifications?category=system')).items.filter(item => item.title.includes('核验截止'));
    assert.equal(upcoming.length,1);
    assert.match(upcoming[0].title,/还有 1 天/);
    const weekNotices = (await responseJson(restored,'/api/notifications?category=system')).items.filter(item => item.title.includes('核验周计划'));
    assert.equal(weekNotices.length,1);
    assert.match(weekNotices[0].title,/还有 7 天/);
    const otherCookie = restored.getCookie();
    await restored.signIn('/api/auth/login',changedPassword);
    const otherSession = (await responseJson(restored,'/api/auth/sessions')).find(item => !item.current);
    assert.ok(otherSession?.ip);
    await restored.request('/api/auth/sessions/'+otherSession.id,{method:'DELETE',status:204});
    assert.equal((await (await fetch(restored.origin+'/api/auth/session',{headers:{Cookie:otherCookie}})).json()).user,null);
    const freshToken = await responseJson(restored,'/api/settings/notify-token',{method:'POST'});
    const input = {category:'solar',title:'装机简报',source:'测试投递方',url:'https://example.invalid/solar'};
    await restored.request('/api/integrations/news',{method:'POST',body:input,status:401,authenticated:false});
    await restored.request('/api/integrations/news',{method:'POST',body:input,status:201,headers:{'X-Notify-Token':freshToken.token},authenticated:false});
    assert.ok((await responseJson(restored,'/api/news?category=solar')).some(item => item.title === input.title));
    console.log('✓ 全局搜索、统计、存储、倒数日去重、会话撤销与资讯独立令牌');
    await checkV2Projects(restored);
    await import('./v2-productivity-check.mjs');
  } finally {
    stream?.close();
    try {
      await Promise.all([server?.stop(), restored?.stop()]);
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

await smoke();
