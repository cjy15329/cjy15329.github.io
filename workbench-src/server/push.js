import webPush from 'web-push';
import { Router } from 'express';
import { httpError } from './http.js';
import { notificationSilent } from './shanghai.js';

const defaultSubject = 'mailto:workbench@example.com';
const vapidSetting = 'webPushVapid';

function readKeys(db) {
  const get = db.prepare('SELECT value FROM settings WHERE key=?');
  let row = get.get(vapidSetting);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO settings VALUES (?,?)').run(vapidSetting, JSON.stringify(webPush.generateVAPIDKeys()));
    row = get.get(vapidSetting);
  }
  return JSON.parse(row.value);
}

function endpointUrl(value) {
  try {
    if (typeof value !== 'string' || value.length > 2048) return null;
    const url = new URL(value);
    const provider = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname)
      || url.hostname.endsWith('.push.apple.com') || url.hostname.endsWith('.notify.windows.com');
    if (!provider || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

function validKey(value, length) {
  return typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value) && Buffer.from(value, 'base64url').length === length;
}

export function createPush({ db, getSettings, subject = defaultSubject, send = (...args) => webPush.sendNotification(...args) }) {
  const keys = readKeys(db);
  const router = Router();
  const existing = db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint=?');
  const all = db.prepare('SELECT endpoint,p256dh,auth FROM push_subscriptions ORDER BY created_at');
  const remove = db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?');
  const save = db.prepare(`
    INSERT INTO push_subscriptions VALUES (?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth
  `);
  let queue = Promise.resolve();
  const publicInfo = { publicKey: keys.publicKey };
  router.get('/key', (_req, res) => res.json(publicInfo));
  router.post('/subscriptions/status', (req, res) => {
    const endpoint = endpointUrl(req.body?.endpoint);
    res.json({ subscribed: Boolean(endpoint && existing.get(endpoint)) });
  });
  router.post('/subscriptions', (req, res) => {
    const endpoint = endpointUrl(req.body?.endpoint);
    const { p256dh, auth } = req.body?.keys ?? {};
    if (!endpoint || !validKey(p256dh, 65) || Buffer.from(p256dh, 'base64url')[0] !== 4 || !validKey(auth, 16)) {
      throw httpError(400, '此设备的推送订阅格式或服务商不受支持');
    }
    if (!existing.get(endpoint) && all.all().length >= 40) throw httpError(409, '设备订阅数量已达上限');
    save.run(endpoint, p256dh, auth, Date.now());
    res.status(201).json({ subscribed: true });
  });
  router.delete('/subscriptions', (req, res) => {
    const endpoint = endpointUrl(req.body?.endpoint);
    if (!endpoint) throw httpError(400, '推送订阅地址无效');
    remove.run(endpoint);
    res.status(204).end();
  });

  function enqueue(item) {
    if (item.silent) return;
    queue = queue.then(async () => {
      if (notificationSilent(getSettings(), item.category)) return;
      // 限制载荷，长通知可从通知中心读取完整内容。
      const payload = JSON.stringify({
        id: item.id, title: item.title, body: Array.from(item.body).slice(0, 280).join(''), link: item.link,
      });
      await Promise.all(all.all().map(async (record) => {
        try {
          await send({ endpoint: record.endpoint, keys: { p256dh: record.p256dh, auth: record.auth } }, payload, {
            vapidDetails: { subject, ...keys }, TTL: 300, timeout: 8_000,
          });
        } catch (error) {
          if ([404, 410].includes(error.statusCode)) remove.run(record.endpoint);
          else console.warn('设备推送失败', error.statusCode || error.code || '推送服务不可达');
        }
      }));
    }).catch(error => console.warn('推送队列失败', error.message));
  }
  return { router, enqueue, idle: () => queue };
}
