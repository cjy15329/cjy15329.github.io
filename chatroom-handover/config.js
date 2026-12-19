import { copyFileSync, constants, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = fileURLToPath(new URL('../', import.meta.url));
const dataDir = resolve(process.env.DATA_DIR || resolve(rootDir, 'data'));
const bundledSources = resolve(rootDir, 'config/news-sources.json');
export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  dataDir,
  webDir: resolve(rootDir, 'web/dist'),
  sourcesPath: resolve(process.env.NEWS_SOURCES_PATH || resolve(dataDir, 'news-sources.json')),
  dashboardSourcesPath: resolve(process.env.DASHBOARD_SOURCES_PATH || resolve(rootDir, 'config/dashboard-sources.json')),
  webPushSubject: process.env.WEB_PUSH_SUBJECT || undefined,
  secureCookie: process.env.COOKIE_SECURE === '1',
  proxyHops: Number(process.env.TRUST_PROXY_HOPS || 0),
  seed: process.env.SEED_DEMO === '1',
  chatBasePath: '/roomchat',
  chatDataDir: resolve(process.env.CHAT_DATA_DIR || resolve(dataDir, 'chatroom')),
  chatRoomCode: process.env.CHAT_ROOM_CODE || '',
  chatApiTokens: (() => { try { return JSON.parse(process.env.CHAT_API_TOKENS || '{}' ); } catch { return {}; } })(),
  chatMemberKeys: (() => { try { return JSON.parse(process.env.CHAT_MEMBER_KEYS || '{}'); } catch { return {}; } })(),
  newsEnabled: process.env.NEWS_ENABLED !== '0',
  newsIntervalMs: Math.max(5, Number(process.env.NEWS_REFRESH_MINUTES) || 30) * 60_000,
};

export function initializeSources() {
  if (process.env.NEWS_SOURCES_PATH) return;
  try {
    copyFileSync(bundledSources, config.sourcesPath, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // 只升级原封未改的 v1 默认列表，保留管理员修改过的资讯源。
    const v1 = { id: 'hugging-face-blog', name: 'Hugging Face 博客', category: 'ai', format: 'rss', url: 'https://huggingface.co/blog/feed.xml' };
    let rows;
    try { rows = JSON.parse(readFileSync(config.sourcesPath, 'utf8')); } catch { return; }
    if (Array.isArray(rows) && rows.length === 1 && rows[0] && Object.keys(rows[0]).length === 5
      && Object.entries(v1).every(([key, value]) => rows[0][key] === value)) {
      const next = config.sourcesPath + '.upgrade-' + process.pid;
      writeFileSync(next, readFileSync(bundledSources));
      renameSync(next, config.sourcesPath);
    }
  }
}
