import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { digest } from './auth.js';
import { httpError } from './http.js';

const defaults = {
  endReminderMinutes: 30,
  defaultInspectionHours: 4,
  todoReminderMinutes: 30,
  theme: 'system',
  quietHours: { enabled: true, start: '23:30', end: '08:10' },
  abnormalBypassQuiet: false,
  morningBriefEnabled: true,
  startReminderMinutes: 30,
  notificationPopups: { test: true, abnormal: true, todo: true, agent: true, system: true },
  compressPhotos: true,
  timelinePhrases: ['温度正常，运行稳定', '外观检查无异常', '按计划巡检，无异常'],
  countdowns: [],
};

const validClock = (value) => typeof value === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
function countdowns(value) {
  if (!Array.isArray(value) || value.length > 30) throw httpError(400, '最多保存 30 个倒数日');
  const ids = new Set();
  return value.map((item) => {
    const id = item?.id || randomUUID();
    const title = typeof item?.name === 'string' ? item.name.trim() : '';
    const date = item?.date;
    const parsed = new Date(date + 'T00:00:00Z');
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(id) || ids.has(id)
      || !title || title.length > 80 || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw httpError(400, '倒数日名称或日期无效');
    }
    ids.add(id);
    return { id, name: title, date };
  });
}

export function createSettings(db, onChange) {
  const router = Router();
  const read = db.prepare('SELECT value FROM settings WHERE key=?');
  const write = db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const stored = (key) => read.get(key)?.value;
  const getSettings = () => Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
    const raw = stored(key);
    return [key, raw === undefined ? value : JSON.parse(raw)];
  }));
  const response = () => ({ ...getSettings(), hasNotifyToken: Boolean(stored('notifyTokenHash')) });
  router.get('/', (_req, res) => res.json(response()));
  router.patch('/', (req, res) => {
    const input = req.body || {};
    if (typeof input !== 'object' || Array.isArray(input)) throw httpError(400, '设置内容格式无效');
    const patch = {};
    for (const [key, label, min, max, integer] of [
      ['startReminderMinutes', '开始提醒提前量', 0, 10080, true],
      ['endReminderMinutes', '结束提醒提前量', 0, 10080, true],
      ['defaultInspectionHours', '默认巡检间隔', 0, 168, false],
      ['todoReminderMinutes', '待办提醒提前量', 0, 10080, true],
    ]) {
      if (!(key in input)) continue;
      const value = input[key];
      if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
        throw httpError(400, `${label}须为 ${min}–${max} 之间的${integer ? '整数' : '数字'}`);
      }
      patch[key] = value;
    }
    if (patch.defaultInspectionHours > 0 && patch.defaultInspectionHours < 1 / 60) {
      throw httpError(400, '默认巡检间隔须为 0 或至少 1 分钟');
    }
    if ('theme' in input) {
      if (!['dark', 'light', 'system'].includes(input.theme)) throw httpError(400, '请选择跟随系统、深色或浅色主题');
      patch.theme = input.theme;
    }
    if ('quietHours' in input) {
      const { enabled, start, end } = input.quietHours ?? {};
      if (typeof enabled !== 'boolean' || !validClock(start) || !validClock(end)) throw httpError(400, '免打扰时段须使用 HH:mm 格式');
      patch.quietHours = { enabled, start, end };
    }
    if ('notificationPopups' in input) {
      const current = getSettings().notificationPopups;
      const value = input.notificationPopups;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw httpError(400, '通知分类设置无效');
      patch.notificationPopups = { ...current };
      for (const category of Object.keys(defaults.notificationPopups)) {
        if (!Object.hasOwn(value, category)) continue;
        if (typeof value[category] !== 'boolean') throw httpError(400, '通知分类开关须为布尔值');
        patch.notificationPopups[category] = value[category];
      }
    }
    for (const key of ['abnormalBypassQuiet', 'morningBriefEnabled']) {
      if (!(key in input)) continue;
      if (typeof input[key] !== 'boolean') throw httpError(400, '开关设置须为布尔值');
      patch[key] = input[key];
    }
    if ('compressPhotos' in input) {
      if (typeof input.compressPhotos !== 'boolean') throw httpError(400, '照片压缩设置无效');
      patch.compressPhotos = input.compressPhotos;
    }
    if ('timelinePhrases' in input) {
      if (!Array.isArray(input.timelinePhrases) || input.timelinePhrases.length > 20
        || input.timelinePhrases.some(value => typeof value !== 'string' || !value.trim() || value.trim().length > 100)) {
        throw httpError(400, '可保存最多 20 条常用语，每条 1–100 字');
      }
      patch.timelinePhrases = [...new Set(input.timelinePhrases.map(value => value.trim()))];
    }
    if ('countdowns' in input) patch.countdowns = countdowns(input.countdowns);
    db.transaction(() => {
      for (const [key, value] of Object.entries(patch)) write.run(key, JSON.stringify(value));
    })();
    if (Object.keys(patch).some(key => key !== 'theme')) onChange();
    res.json(response());
  });
  router.post('/notify-token', (_req, res) => {
    const token = randomBytes(32).toString('hex');
    write.run('notifyTokenHash', digest(token));
    res.json({ token });
  });

  function validateToken(value) {
    const hash = stored('notifyTokenHash');
    return Boolean(hash && typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
      && timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(digest(value), 'hex')));
  }
  return { router, getSettings, validateToken };
}
