import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import express from 'express';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { readPublicFeed, validPublicFeedUrl, webUrl } from './feed-fetch.js';

const categories = ['china', 'ai', 'github', 'solar', 'interests'];
const maxFeedBytes = 2 * 1024 * 1024;
const maxSourceItems = 200;
const xml = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
});

export function setupNews(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS news_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sourceKey TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL,
      source TEXT NOT NULL,
      publishedAt INTEGER,
      cachedAt INTEGER NOT NULL,
      UNIQUE (sourceKey, url)
    );
    CREATE INDEX IF NOT EXISTS news_category ON news_items (category);
  `);
  const columns = db.prepare('PRAGMA table_info(news_items)').all().map(column => column.name);
  if (!columns.includes('readAt')) db.exec('ALTER TABLE news_items ADD COLUMN readAt INTEGER');
  if (!columns.includes('starred')) db.exec('ALTER TABLE news_items ADD COLUMN starred INTEGER NOT NULL DEFAULT 0');
  if (!columns.includes('titleZh')) db.exec('ALTER TABLE news_items ADD COLUMN titleZh TEXT');
  if (!columns.includes('summaryZh')) db.exec('ALTER TABLE news_items ADD COLUMN summaryZh TEXT');
  if (!columns.includes('zhTried')) db.exec('ALTER TABLE news_items ADD COLUMN zhTried INTEGER NOT NULL DEFAULT 0');
  if (!columns.includes('image')) db.exec('ALTER TABLE news_items ADD COLUMN image TEXT');
}

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function textValue(node) {
  if (typeof node === 'string') return node;
  if (node && typeof node === 'object') return textValue(node['#text']);
  return '';
}

function unescapeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (matched, value) => {
    if (!value.startsWith('#')) return named[value.toLowerCase()];
    const hex = value[1].toLowerCase() === 'x';
    const point = Number.parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10FFFF && (point < 0xD800 || point > 0xDFFF)
      ? String.fromCodePoint(point) : matched;
  });
}

function plainText(node, maxLength) {
  return unescapeEntities(textValue(node).slice(0, 8000))
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function parsedDate(value) {
  const milliseconds = typeof value === 'number' ? value : Date.parse(textValue(value));
  return Number.isSafeInteger(milliseconds) && Number.isFinite(new Date(milliseconds).getTime()) ? milliseconds : null;
}

function arrayOf(node) {
  return Array.isArray(node) ? node : node == null ? [] : [node];
}

function firstImage(node) {
  const html = unescapeEntities(textValue(node).slice(0, 20000));
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match ? match[1] : null;
}

function xmlEntries(body) {
  // 拒绝自定义实体和 DTD，避免远程 XML 扩展实体。
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(body) || XMLValidator.validate(body) !== true) {
    throw new Error('资讯 XML 格式无效');
  }
  const parsed = xml.parse(body);
  if (parsed.rss?.channel) {
    return arrayOf(parsed.rss.channel.item).map(item => ({
      title: item?.title,
      url: unescapeEntities(textValue(item?.link)),
      summary: item?.description,
      image: firstImage(item?.['content:encoded'] ?? item?.encoded ?? item?.description),
      publishedAt: item?.pubDate ?? item?.date,
    }));
  }
  if (parsed.feed !== undefined) {
    return arrayOf(parsed.feed?.entry).map(item => {
      const link = arrayOf(item?.link).find(value => !value?.['@_rel'] || value['@_rel'] === 'alternate');
      return {
        title: item?.title,
        url: unescapeEntities(link?.['@_href'] ?? textValue(link)),
        summary: item?.summary ?? item?.content,
        publishedAt: item?.published ?? item?.updated,
      };
    });
  }
  throw new Error('资讯源须返回 RSS 2.0 或 Atom');
}

function getPath(value, path) {
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function jsonEntries(body, source) {
  const parsed = JSON.parse(body);
  const values = source.itemsPath
    ? getPath(parsed, source.itemsPath)
    : Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(values)) throw new Error('资讯 JSON 中没有文章列表');

  const pick = (item, key, fallbacks) => {
    const path = source.fields?.[key];
    if (path) return getPath(item, path);
    return fallbacks.map(field => item?.[field]).find(value => value != null && value !== '');
  };
  return values.map(item => ({
    title: pick(item, 'title', ['title']),
    url: pick(item, 'url', ['url', 'external_url', 'link']),
    summary: pick(item, 'summary', ['summary', 'description', 'content_text', 'content_html']),
    publishedAt: pick(item, 'publishedAt', ['publishedAt', 'date_published', 'pubDate', 'date']),
  }));
}

async function readFeed(response) {
  if (!response.ok || !response.body) throw new Error(`资讯源返回 HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxFeedBytes) {
        await reader.cancel();
        throw new Error('资讯源响应超过 2 MB');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function validSource(source) {
  return source && typeof source.id === 'string' && /^[a-z0-9_-]{1,60}$/i.test(source.id)
    && typeof source.name === 'string' && source.name.trim() && source.name.length <= 100
    && categories.includes(source.category) && ['rss', 'json'].includes(source.format)
    && validPublicFeedUrl(source.url) && (source.itemsPath === undefined || typeof source.itemsPath === 'string')
    && (source.enabled === undefined || typeof source.enabled === 'boolean')
    && (source.fields === undefined || (
      source.fields && typeof source.fields === 'object' && !Array.isArray(source.fields)
      && Object.values(source.fields).every(value => typeof value === 'string')
    ));
}

function writeNews(db) {
  return db.prepare(`
    INSERT INTO news_items (sourceKey, title, url, summary, category, source, publishedAt, cachedAt, image)
    VALUES (@sourceKey, @title, @url, @summary, @category, @source, @publishedAt, @cachedAt, @image)
    ON CONFLICT (sourceKey, url) DO UPDATE SET
      title = excluded.title, summary = excluded.summary, category = excluded.category,
      source = excluded.source, image = COALESCE(excluded.image, news_items.image), publishedAt = COALESCE(excluded.publishedAt, news_items.publishedAt),
      titleZh = CASE WHEN excluded.title IS NOT news_items.title OR excluded.summary IS NOT news_items.summary THEN NULL ELSE news_items.titleZh END,
      summaryZh = CASE WHEN excluded.title IS NOT news_items.title OR excluded.summary IS NOT news_items.summary THEN NULL ELSE news_items.summaryZh END,
      zhTried = CASE WHEN excluded.title IS NOT news_items.title OR excluded.summary IS NOT news_items.summary THEN 0 ELSE news_items.zhTried END
  `);
}

function defaultDateUrl(template) {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  return template.replaceAll('{since7d}', since);
}

async function fetchItems(source, fetchImpl) {
  if (!validSource(source)) fail('请检查名称、分类、格式和公网资讯地址');
  const url = defaultDateUrl(source.url);
  const accept = source.format === 'json'
    ? 'application/json, application/feed+json'
    : 'application/rss+xml, application/atom+xml, application/xml, text/xml';
  const body = fetchImpl
    ? await readFeed(await fetchImpl(url, { headers: { accept }, redirect: 'error', signal: AbortSignal.timeout(12_000) }))
    : await readPublicFeed(url, { accept, maxBytes: maxFeedBytes });
  const entries = source.format === 'json' ? jsonEntries(body, source) : xmlEntries(body);
  const items = entries.map(item => ({
    title: plainText(item.title, 300),
    url: webUrl(item.url, url),
    summary: plainText(item.summary, 500),
    image: item.image ? webUrl(item.image, url) : null,
    publishedAt: parsedDate(item.publishedAt),
  })).filter(item => item.title && item.url);
  if (entries.length && !items.length) throw new Error('资讯源未返回可用标题和链接');
  return items;
}

async function readSources(sourcesPath) {
  const sources = JSON.parse(await readFile(sourcesPath, 'utf8'));
  if (!Array.isArray(sources)) throw new Error('资讯源须使用 JSON 数组');
  return sources;
}

let translating = false;
function needsChinese(text) {
  if (typeof text !== 'string' || !text) return false;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return latin >= 8 && cjk / Math.max(1, cjk + latin) < 0.3;
}
async function translatePending(db, env = process.env) {
  const key = env.AGENT_API_KEY?.trim();
  if (!key || translating) return;
  translating = true;
  try {
    const rows = db.prepare('SELECT id, title, summary FROM news_items WHERE titleZh IS NULL AND zhTried < 3 ORDER BY id DESC LIMIT 48').all();
    const todo = [];
    const skip = db.prepare("UPDATE news_items SET titleZh = '' WHERE id = ?");
    for (const row of rows) {
      // 标题已是中文但摘要仍是英文的条目也要进翻译队列，否则摘要永远是英文
      if (needsChinese(row.title) || needsChinese(row.summary)) todo.push(row);
      else skip.run(row.id);
    }
    if (!todo.length) return;
    const base = (env.AGENT_API_BASE?.trim() || 'https://api.deepseek.com').replace(/\/+$/, '');
    const model = env.TRANSLATE_MODEL?.trim() || env.AGENT_MODEL?.trim() || 'deepseek-chat';
    const update = db.prepare('UPDATE news_items SET titleZh = ?, summaryZh = ? WHERE id = ?');
    const bump = db.prepare('UPDATE news_items SET zhTried = zhTried + 1 WHERE id = ?');
    for (let offset = 0; offset < todo.length; offset += 8) {
      const batch = todo.slice(offset, offset + 8);
      try {
        const response = await fetch(`${base}/chat/completions`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model, stream: false,
            messages: [
              { role: 'system', content: '你是翻译助手。把用户给出的新闻标题和摘要翻译成简体中文，保留产品名、公司名、人名、GitHub 仓库名等专有名词的英文原文，译文通顺简洁。只输出一个 JSON 数组，每项为 {"t":"标题译文","s":"摘要译文"}，顺序与输入一致，不要输出任何其他文字。' },
              { role: 'user', content: JSON.stringify(batch.map(row => ({ t: row.title, s: row.summary }))) },
            ],
          }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const content = data.choices?.[0]?.message?.content ?? '';
        const match = content.match(/\[[\s\S]*\]/);
        const parsed = match ? JSON.parse(match[0]) : null;
        if (!Array.isArray(parsed) || parsed.length !== batch.length) throw new Error('译文格式无效');
        batch.forEach((row, index) => {
          const t = typeof parsed[index]?.t === 'string' ? parsed[index].t.trim().slice(0, 300) : '';
          const s = typeof parsed[index]?.s === 'string' ? parsed[index].s.trim().slice(0, 500) : '';
          const needTitle = needsChinese(row.title);
          const needSummary = needsChinese(row.summary);
          if ((needTitle && !t) || (needSummary && !s)) { bump.run(row.id); return; }
          update.run(needTitle ? t : '', needSummary ? s : '', row.id);
        });
      } catch {
        for (const row of batch) bump.run(row.id);
      }
    }
  } catch {
    console.warn('资讯翻译失败，稍后重试');
  } finally {
    translating = false;
  }
}

export function createNewsRefresher({ db, sourcesPath, fetchImpl, env = process.env }) {
  const upsert = writeNews(db);
  const prune = db.prepare(`
    DELETE FROM news_items WHERE sourceKey = ? AND id IN (
      SELECT id FROM news_items WHERE sourceKey = ? AND starred = 0
      ORDER BY COALESCE(publishedAt, cachedAt) DESC, id DESC LIMIT -1 OFFSET ?
    )
  `);
  const persist = db.transaction((source, items) => {
    const cachedAt = Date.now();
    for (const item of items) upsert.run({
      ...item,
      sourceKey: source.id,
      source: source.name,
      category: source.category,
      cachedAt,
    });
    prune.run(source.id, source.id, maxSourceItems);
  });

  async function refreshOne(source) {
    persist(source, await fetchItems(source, fetchImpl));
  }

  async function refreshAll() {
    let sources;
    try {
      sources = (await readSources(sourcesPath)).filter(source => source?.enabled !== false);
    } catch {
      console.warn('资讯源配置读取失败，继续使用已有缓存');
      return { succeeded: 0, failed: 1 };
    }
    const seen = new Set();
    const result = { succeeded: 0, failed: 0 };
    const failedSources = [];
    // 限定并发数，单一订阅源失败时其他源仍可写入缓存。
    for (let offset = 0; offset < sources.length; offset += 4) {
      const batchSources = sources.slice(offset, offset + 4);
      const batch = await Promise.allSettled(batchSources.map(async source => {
        if (seen.has(source?.id)) throw new Error('资讯源标识重复');
        seen.add(source?.id);
        await refreshOne(source);
      }));
      for (let index = 0; index < batch.length; index += 1) {
        const entry = batch[index];
        if (entry.status === 'fulfilled') result.succeeded += 1;
        else { result.failed += 1; failedSources.push(batchSources[index]?.name || batchSources[index]?.id || batchSources[index]?.url || '未知'); }
      }
    }
    if (result.failed) console.warn(`${result.failed} 个资讯源拉取失败（${failedSources.join('、')}），继续使用已有缓存`);
    return result;
  }

  let running;
  return function refreshNews() {
    running ??= refreshAll().finally(() => { running = undefined; void translatePending(db, env); });
    return running;
  };
}

const articleColumns = `id, title, titleZh, url, summary, summaryZh, category, source, sourceKey, readAt, starred, image,
  COALESCE(publishedAt, cachedAt) AS publishedAt`;

function articleView(row) {
  return { ...row, starred: Boolean(row.starred) };
}

function sourceInput(body, current = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('资讯源资料格式有误');
  const source = { ...current };
  for (const key of ['name', 'url', 'format', 'category', 'enabled', 'itemsPath', 'fields']) {
    if (Object.hasOwn(body, key)) source[key] = typeof body[key] === 'string' ? body[key].trim() : body[key];
  }
  if (!validSource(source)) fail('请检查名称、分类、格式和公网资讯地址');
  return source;
}

function sourceSettings(router, { sourcesPath, fetchImpl }) {
  let writing = Promise.resolve();
  function change(transform) {
    const next = writing.then(async () => {
      let sources;
      try { sources = await readSources(sourcesPath); }
      catch (error) {
        if (error.code !== 'ENOENT') fail('资讯源配置不是有效 JSON 数组，请修复文件后重试', 409);
        sources = [];
      }
      const result = transform(sources);
      const temporary = `${sourcesPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(sources, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
        await rename(temporary, sourcesPath);
      } finally {
        await rm(temporary, { force: true });
      }
      return result;
    });
    writing = next.catch(() => {});
    return next;
  }
  function find(sources, id) {
    const index = sources.findIndex(source => source?.id === id);
    if (index < 0) fail('资讯源不存在', 404);
    return index;
  }
  router.get('/sources', async (_req, res) => {
    try { res.json(await readSources(sourcesPath)); }
    catch (error) {
      if (error.code === 'ENOENT') return res.json([]);
      fail('资讯源配置不是有效 JSON 数组，请修复文件后重试', 409);
    }
  });
  router.post('/sources', async (req, res) => res.status(201).json(await change(sources => {
    if (sources.length >= 50) fail('最多可以设置 50 个资讯源');
    const source = sourceInput(req.body, { id: randomUUID(), enabled: true });
    sources.push(source);
    return source;
  })));
  router.patch('/sources/:id', async (req, res) => res.json(await change(sources => {
    const index = find(sources, req.params.id);
    sources[index] = sourceInput(req.body, sources[index]);
    return sources[index];
  })));
  router.delete('/sources/:id', async (req, res) => {
    await change(sources => sources.splice(find(sources, req.params.id), 1));
    res.sendStatus(204);
  });
  router.post('/sources/test', async (req, res) => {
    const source = sourceInput(req.body, { id: 'test' });
    try {
      const items = await fetchItems(source, fetchImpl);
      res.json({ ok: true, count: items.length, sample: items[0]?.title ?? null });
    } catch (error) {
      res.json({ ok: false, count: 0, error: error.name === 'AbortError' ? '资讯源拉取超时' : error.message });
    }
  });
}

export function newsRouter({ db, refreshNews, sourcesPath, fetchImpl }) {
  const router = express.Router();
  if (sourcesPath) sourceSettings(router, { sourcesPath, fetchImpl });
  const byId = db.prepare(`SELECT ${articleColumns} FROM news_items WHERE id = ?`);
  const origins = db.prepare('SELECT sourceKey AS id, source AS name FROM news_items WHERE id IN (SELECT MAX(id) FROM news_items GROUP BY sourceKey) ORDER BY source');
  router.get('/origins', (_request, response) => response.json(origins.all()));
  router.get('/', (request, response) => {
    const { category, source, unread, starred } = request.query;
    if (category !== undefined && !categories.includes(category)) fail('资讯分类无效');
    if (source !== undefined && (typeof source !== 'string' || source.length > 150)) fail('资讯来源无效');
    const filters = [];
    const values = [];
    if (category) { filters.push('category = ?'); values.push(category); }
    if (source) { filters.push('sourceKey = ?'); values.push(source); }
    if (unread === '1') filters.push('readAt IS NULL');
    if (starred === '1') filters.push('starred = 1');
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT ${articleColumns} FROM news_items ${where}
      ORDER BY COALESCE(news_items.publishedAt, cachedAt) DESC, id DESC LIMIT 200`).all(...values);
    response.json(rows.map(articleView));
  });
  router.patch('/:id', (req, res) => {
    const item = byId.get(req.params.id);
    if (!item) fail('资讯不存在', 404);
    const read = req.body?.read;
    const starred = req.body?.starred;
    if ((read === undefined && starred === undefined)
      || (read !== undefined && typeof read !== 'boolean')
      || (starred !== undefined && typeof starred !== 'boolean')) {
      fail('已读和收藏须使用布尔值');
    }
    const readAt = read === undefined ? item.readAt : read ? (item.readAt ?? Date.now()) : null;
    db.prepare('UPDATE news_items SET readAt=?, starred=? WHERE id=?')
      .run(readAt, starred === undefined ? item.starred : Number(starred), item.id);
    res.json(articleView(byId.get(item.id)));
  });
  router.post('/refresh', async (_request, response) => response.json(await refreshNews()));
  return router;
}

export function externalNews(db) {
  const upsert = writeNews(db);
  const find = db.prepare(`SELECT ${articleColumns} FROM news_items WHERE sourceKey = ? AND url = ?`);
  const text = (value, label, max, required = false) => {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
      fail(`${label}无效，长度上限为 ${max} 字符`);
    }
    return value.trim();
  };
  return (request, response) => {
    const { category, title, url, summary = '', source } = request.body ?? {};
    if (!categories.includes(category)) fail('资讯分类无效');
    const link = webUrl(url);
    if (!link) fail('资讯链接须为 HTTP(S) 网址');
    const label = text(source, '来源', 100, true);
    const sourceKey = `external:${createHash('sha256').update(label).digest('hex')}`;
    upsert.run({ sourceKey, source: label, category, url: link,
      title: text(title, '标题', 300, true), summary: text(summary, '摘要', 500),
      publishedAt: null, cachedAt: Date.now() });
    response.status(201).json(articleView(find.get(sourceKey, link)));
  };
}
