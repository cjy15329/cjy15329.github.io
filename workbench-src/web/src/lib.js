export async function api(path, options = {}) {
  const { body, headers, ...rest } = options;
  const json = body !== undefined && !(body instanceof FormData);
  const response = await fetch(path, {
    ...rest,
    headers: json ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: json ? JSON.stringify(body) : body,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = Object.assign(new Error(payload?.error || `请求失败（${response.status}）`), { status: response.status });
    if (response.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('session-expired'));
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

export const zone = 'Asia/Shanghai';
export function dateLabel(value, options = { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return new Intl.DateTimeFormat('zh-CN', { ...options, timeZone: zone, hourCycle: 'h23' }).format(value);
}
export function localInput(value) {
  if (value == null) return '';
  const part = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    timeZone: zone, hourCycle: 'h23',
  }).format(value);
  return part.replace(' ', 'T');
}
export const toTimestamp = (value) => value ? Date.parse(value + '+08:00') : null;

export function dueToday(todo, now) {
  return !todo.completed && todo.dueAt != null && localInput(todo.dueAt).slice(0, 10) <= localInput(now).slice(0, 10);
}

export const notificationLabels = { test: '试验提醒', abnormal: '异常', todo: '待办提醒', agent: '智能体消息', system: '系统' };
export const newsLabels = { china: '国内', ai: 'AI 圈', github: 'GitHub 热门', solar: '光伏储能', interests: '兴趣' };
export const priorityLabels = { high: '高', medium: '中', low: '低' };
