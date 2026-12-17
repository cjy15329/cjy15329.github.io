export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

// 界面和集成仅接受站内路径或 http(s) 链接。
export function safeLink(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/u.test(value)) throw httpError(400, '链接格式无效');
  if ((value.startsWith('/') && !value.startsWith('//')) || value.startsWith('#/')) return value;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  throw httpError(400, '链接格式无效');
}

export function sameOrigin(req, _res, next) {
  const origin = req.get('Origin');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin) {
    try {
      if (new URL(origin).host !== req.get('Host')) throw new Error();
    } catch {
      return next(httpError(403, '请求来源与站点不匹配'));
    }
  }
  next();
}
