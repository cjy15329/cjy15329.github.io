import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import MarkdownIt from 'markdown-it';
import { saveProject, setupProjects } from '../server/projects/store.js';
import {
  agentRouter, createNewsRefresher, externalNews, newsRouter, readPublicFeed, setupProductivity, todosRouter,
} from '../server/productivity/index.js';

const directory = await mkdtemp(join(tmpdir(), 'workbench-productivity-'));
const db = new Database(join(directory, 'test.sqlite'));
let server;

try {
  db.pragma('foreign_keys = ON');
  // 模拟一个带已有待办的 v1 数据库，检查自动迁移不会覆盖记录。
  db.exec(`CREATE TABLE todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, notes TEXT NOT NULL,
    dueAt INTEGER, priority TEXT NOT NULL, tag TEXT NOT NULL, completed INTEGER NOT NULL,
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, demo INTEGER NOT NULL, seedKey TEXT UNIQUE
  );
  INSERT INTO todos VALUES (1, '旧版待办', '保留记录', NULL, 'medium', '工作', 0, 0, 0, 0, NULL);`);
  setupProjects(db);
  setupProductivity(db);
  setupProductivity(db);
  const now = Date.now();
  const projectId = saveProject(db, {
    name: '示例甲 干热工作', type: '干热工作', status: 'running', plannedEnd: now + 300_000,
    actualStart: now - 360_000, samples: [{ model: 'LAB-A', sn: 'S1' }],
  });
  const secondProject = saveProject(db, {
    name: '示例乙 干热工作', type: '干热工作', status: 'running', plannedEnd: now + 400_000,
    actualStart: now - 360_000, samples: [{ model: 'LAB-A', sn: 'S2' }],
  });

  const sourcesPath = join(directory, 'news-sources.json');
  await writeFile(sourcesPath, '[]');
  const sampleItem = { title: '测试文章', url: 'https://example.invalid/story', publishedAt: now };
  let failFeed = false;
  const fetchImpl = async () => failFeed ? new Response(null, { status: 503 }) : Response.json({ items: [sampleItem] });
  const refreshNews = createNewsRefresher({ db, sourcesPath, fetchImpl });
  const app = express();
  app.use(express.json());
  let modelPayload;
  app.post('/model/v1/chat/completions', (req, res) => {
    assert.equal(req.get('Authorization'), 'Bearer local-smoke-only');
    modelPayload = req.body;
    res.json({ choices: [{ message: { content: '**示例甲**的结束时间更近。' } }] });
  });
  app.use('/api/news', newsRouter({ db, refreshNews, sourcesPath, fetchImpl }));
  app.use('/api/todos', todosRouter({ db }));
  app.post('/api/integrations/news', externalNews(db));
  app.use('/unconfigured', agentRouter({ db, env: {} }));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  app.use('/api/agent', agentRouter({ db, env: {
    AGENT_API_KEY: 'local-smoke-only', AGENT_API_BASE: `${origin}/model/v1`, AGENT_MODEL: 'mock-model',
  } }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));

  async function request(path, method = 'GET', body, status = 200) {
    const response = await fetch(origin + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
    });
    if (response.status === 204 && status === 204) return null;
    const value = await response.json();
    assert.equal(response.status, status, `${method} ${path} ${JSON.stringify(value)}`);
    return value;
  }

  const sources = '/api/news/sources';
  const input = { name: '示例 JSON', category: 'ai', format: 'json', url: 'https://example.invalid/feed' };
  const created = await request(sources, 'POST', input, 201);
  assert.equal((await request(sources)).length, 1);
  const test = await request(`${sources}/test`, 'POST', input);
  assert.deepEqual(test, { ok: true, count: 1, sample: sampleItem.title });
  await request(`${sources}/${created.id}`, 'PATCH', { enabled: false, name: '改名后' });
  assert.equal(JSON.parse(await readFile(sourcesPath, 'utf8'))[0].enabled, false);
  assert.deepEqual(await request('/api/news/refresh', 'POST'), { succeeded: 0, failed: 0 });
  await request(`${sources}/${created.id}`, 'PATCH', { enabled: true });
  assert.deepEqual(await request('/api/news/refresh', 'POST'), { succeeded: 1, failed: 0 });
  failFeed = true;
  assert.equal((await request(`${sources}/test`, 'POST', input)).ok, false);
  assert.deepEqual(await request('/api/news/refresh', 'POST'), { succeeded: 0, failed: 1 });
  await request(`${sources}/${created.id}`, 'DELETE', undefined, 204);
  assert.deepEqual(await request(sources), []);
  const [article] = await request(`/api/news?source=${created.id}`);
  assert.equal(article.source, '改名后');
  await request(`/api/news/${article.id}`, 'PATCH', { read: true, starred: true });
  assert.deepEqual(await request('/api/news?unread=1'), []);
  assert.equal((await request('/api/news?starred=1'))[0].starred, true);
  await request(`/api/news/${article.id}`, 'PATCH', { read: false });
  assert.equal((await request('/api/news?unread=1')).length, 1);
  const external = await request('/api/integrations/news', 'POST', {
    category: 'solar', title: '测试外部投递', url: 'https://example.invalid/solar', source: '示例智能体',
  }, 201);
  assert.equal((await request('/api/news?category=solar'))[0].id, external.id);
  await assert.rejects(readPublicFeed('http://127.0.0.1'), /公开/);
  console.log('✓ 资讯源增删改、启停、测试和热刷新、缓存回退、收藏已读和外部投递');

  const [legacy] = await request('/api/todos');
  assert.equal(legacy.notes, '保留记录');
  assert.equal(legacy.repeatRule, 'none');
  const todo = await request('/api/todos', 'POST', { title: '月末事项', repeatRule: 'monthly',
    dueAt: Date.parse('2031-01-31T09:30:00+08:00'), subtasks: [{ title: '核对文件' }, { title: '填写备注' }] }, 201);
  const checklist = await request(`/api/todos/${todo.id}/subtasks/${todo.subtasks[0].id}`, 'PATCH', { completed: true });
  assert.equal(checklist.subtasks[0].completed, true);
  await request(`/api/todos/${todo.id}`, 'PATCH', { completed: true });
  const afterFirst = await request('/api/todos');
  const february = afterFirst.find(item => item.title === todo.title && !item.completed);
  assert.equal(february.dueAt, Date.parse('2031-02-28T09:30:00+08:00'));
  assert.ok(february.subtasks.every(item => !item.completed));
  for (const completed of [false, true]) await request(`/api/todos/${todo.id}`, 'PATCH', { completed });
  assert.equal((await request('/api/todos')).length, afterFirst.length);
  await request(`/api/todos/${february.id}`, 'PATCH', { completed: true });
  const march = (await request('/api/todos')).find(item => item.title === todo.title && !item.completed);
  assert.equal(march.dueAt, Date.parse('2031-03-31T09:30:00+08:00'));
  await request('/api/todos/order', 'PUT', { ids: [march.id, legacy.id] }, 204);
  assert.deepEqual((await request('/api/todos')).slice(0, 2).map(item => item.id), [march.id, legacy.id]);
  console.log('✓ v1 待办迁移、子项勾选、月末重复与防重复生成、持久化顺序');

  const fallback = await request('/unconfigured/chat', 'POST', { message: '记录 LAB-A：巡检正常' }, 201);
  assert.match(fallback.assistant.content, /尚未连接模型/);
  const answer = await request('/api/agent/chat', 'POST', { message: '哪个试验快结束了？' }, 201);
  assert.match(answer.assistant.content, /示例甲/);
  assert.equal(modelPayload.model, 'mock-model');
  assert.equal(modelPayload.messages[0].role, 'system');
  assert.match(modelPayload.messages[0].content, /示例甲/);
  const drafted = await request('/api/agent/chat', 'POST', { message: '记录 LAB-A 巡检：温度稳定' }, 201);
  const draft = drafted.assistant.noteDraft;
  assert.equal(draft.type, 'inspection');
  assert.deepEqual(draft.candidates.map(item => item.id), [projectId, secondProject]);
  const count = db.prepare('SELECT count(*) AS total FROM timeline_entries');
  assert.equal(count.get().total, 0);
  const confirmation = `/api/agent/notes/${drafted.assistant.id}/confirm`;
  await request(confirmation, 'POST', { projectId: 99 }, 400);
  assert.equal(count.get().total, 0);
  const confirmed = await request(confirmation, 'POST', { projectId });
  assert.match(confirmed.assistant.content, new RegExp(`#/projects/${projectId}`));
  assert.equal(confirmed.noteDraft.projectId, projectId);
  await request(confirmation, 'POST', { projectId });
  assert.equal(count.get().total, 1);
  const markdown = new MarkdownIt({ html: false }).disable('image');
  const rendered = markdown.render('[记录](#/projects/1) <img src=x onerror=alert(1)> [不安全](javascript:alert(1))');
  assert.ok(rendered.includes('href="#/projects/1"'));
  assert.ok(rendered.includes('&lt;img'));
  assert.ok(!rendered.includes('href="javascript:'));
  console.log('✓ 本地模型 HTTP mock、数据摘要、候选确认前后与幂等、安全 Markdown');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
  await rm(directory, { recursive: true, force: true });
}
