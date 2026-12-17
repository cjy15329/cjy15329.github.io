import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { httpError } from './http.js';

const cookieName = 'workbench_session';
const sessionAge = 30 * 24 * 60 * 60 * 1000; // 自有设备免密期 30 天（Face ID 受 IP 域名限制无法用，先拉长会话减少输密码次数）
const lockTime = 15 * 60 * 1000;
const rounds = 12;

export const digest = (value) => createHash('sha256').update(value).digest('hex');

function credentials(username, password) {
  if (typeof username !== 'string' || !/^[\p{L}\p{N}_.-]{2,40}$/u.test(username.trim())) {
    throw httpError(400, '用户名须为 2–40 个字母、文字、数字、下划线、点或连字符');
  }
  checkPassword(password);
  return username.trim();
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw httpError(400, '密码至少 8 个字符，且 UTF-8 编码不超过 72 字节');
  }
}

export async function initializeAdmin(db) {
  if (db.prepare('SELECT 1 FROM users WHERE id=1').get()) return false;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username && !password) return false;
  const name = credentials(username, password);
  const hash = await bcrypt.hash(password, rounds);
  return Boolean(db.prepare('INSERT OR IGNORE INTO users VALUES (1, ?, ?, ?)').run(name, hash, Date.now()).changes);
}

export function createAuth(db, secure, onLogin = () => {}) {
  const router = Router();
  const cookie = { httpOnly: true, sameSite: 'strict', secure, path: '/' };
  const findUser = db.prepare('SELECT * FROM users WHERE id=1');
  const findSession = db.prepare(`
    SELECT users.id, users.username, sessions.token_hash AS tokenHash
    FROM sessions JOIN users ON users.id=sessions.user_id
    WHERE sessions.token_hash=? AND sessions.expires_at>?
  `);
  const findLimit = db.prepare('SELECT attempts,expires_at FROM login_limits WHERE ip=? AND expires_at>?');
  const saveLimit = db.prepare('INSERT INTO login_limits VALUES (?, ?, ?) ON CONFLICT(ip) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at');
  const clearLimit = db.prepare('DELETE FROM login_limits WHERE ip=?');

  function session(req) {
    const cookies = (req.get('Cookie') || '').split(';');
    const token = cookies.map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    return token && /^[a-f0-9]{64}$/.test(token) ? findSession.get(digest(token), Date.now()) : undefined;
  }

  function signIn(req, res, username, announce = false) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || '未知';
    const browser = (req.get('User-Agent') || '').slice(0, 220);
    const knownDevice = Boolean(db.prepare('SELECT 1 FROM sessions WHERE ip=? AND user_agent=? LIMIT 1').get(ip, browser));
    db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,public_id,created_at,ip,user_agent) VALUES (?,1,?,?,?,?,?)')
      .run(digest(token), now + sessionAge, randomBytes(16).toString('hex'), now, ip, browser);
    if (announce) onLogin({ now, ip, knownDevice });
    res.cookie(cookieName, token, { ...cookie, maxAge: sessionAge }).json({ username });
  }

  function requireAuth(req, res, next) {
    const current = session(req);
    if (!current) return next(httpError(401, '请先登录'));
    res.locals.session = current;
    next();
  }

  router.get('/session', (req, res) => {
    const current = session(req);
    res.json({ user: current ? { username: current.username } : null, needsSetup: !findUser.get() });
  });

  router.post('/setup', async (req, res) => {
    if (findUser.get()) throw httpError(409, '管理员已经创建，请登录');
    // 单用户工作台：用户名仅作内部标识，初始化时可省略，默认用「管理员」。
    const rawName = typeof req.body?.username === 'string' && req.body.username.trim() ? req.body.username : '管理员';
    const username = credentials(rawName, req.body?.password);
    const passwordHash = await bcrypt.hash(req.body.password, rounds);
    const inserted = db.prepare('INSERT OR IGNORE INTO users VALUES (1, ?, ?, ?)').run(username, passwordHash, Date.now());
    if (!inserted.changes) throw httpError(409, '管理员已经创建，请登录');
    signIn(req, res, username);
  });

  router.post('/login', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const prior = findLimit.get(ip, now);
    if (prior?.attempts >= 5) {
      res.set('Retry-After', String(Math.ceil((prior.expires_at - now) / 1000)));
      throw httpError(429, '登录失败次数过多，请在 15 分钟后重试');
    }
    const user = findUser.get();
    if (!user) throw httpError(409, '请先创建管理员');
    // 单用户工作台：登录只校验密码，对唯一管理员账号的哈希比对，忽略任何用户名输入。
    const { password } = req.body || {};
    const validPassword = typeof password === 'string' && Buffer.byteLength(password) <= 72;
    const matches = validPassword && await bcrypt.compare(password, user.password_hash);
    const stillCurrent = findUser.get()?.password_hash === user.password_hash;
    if (!matches || !stillCurrent) {
      const recordedAt = Date.now();
      const attempts = (findLimit.get(ip, recordedAt)?.attempts || 0) + 1;
      saveLimit.run(ip, attempts, recordedAt + lockTime);
      if (attempts >= 5) {
        res.set('Retry-After', String(lockTime / 1000));
        throw httpError(429, '登录失败次数过多，请在 15 分钟后重试');
      }
      throw httpError(401, '密码不正确');
    }
    clearLimit.run(ip);
    signIn(req, res, user.username, true);
  });

  router.post('/logout', (req, res) => {
    const current = session(req);
    if (current) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(current.tokenHash);
    res.clearCookie(cookieName, cookie).status(204).end();
  });

  router.patch('/password', requireAuth, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    checkPassword(newPassword);
    const user = findUser.get();
    if (typeof currentPassword !== 'string' || Buffer.byteLength(currentPassword) > 72 || !await bcrypt.compare(currentPassword, user.password_hash)) {
      throw httpError(400, '当前密码不正确');
    }
    const passwordHash = await bcrypt.hash(newPassword, rounds);
    db.transaction(() => {
      const changed = db.prepare('UPDATE users SET password_hash=? WHERE id=1 AND password_hash=?').run(passwordHash, user.password_hash);
      if (!changed.changes) throw httpError(409, '密码已经变更，请重新登录');
      db.prepare('DELETE FROM sessions WHERE token_hash<>?').run(res.locals.session.tokenHash);
    })();
    res.status(204).end();
  });
  router.get('/sessions', requireAuth, (_req, res) => {
    const items = db.prepare(`
      SELECT public_id AS id, created_at AS createdAt, ip, user_agent AS userAgent, expires_at AS expiresAt, token_hash AS tokenHash
      FROM sessions WHERE expires_at>? ORDER BY created_at DESC
    `).all(Date.now());
    res.json(items.map(({ tokenHash, ...item }) => ({ ...item, current: tokenHash === res.locals.session.tokenHash })));
  });
  router.delete('/sessions/:id', requireAuth, (req, res) => {
    const item = db.prepare('SELECT token_hash FROM sessions WHERE public_id=? AND expires_at>?').get(req.params.id, Date.now());
    if (!item) throw httpError(404, '会话不存在或已过期');
    if (item.token_hash === res.locals.session.tokenHash) throw httpError(400, '请使用退出登录结束本设备会话');
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(item.token_hash);
    res.status(204).end();
  });

  function cleanup() {
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now);
    db.prepare('DELETE FROM login_limits WHERE expires_at<=?').run(now);
  }

  return { router, requireAuth, session, cleanup };
}
