const hour = 3_600_000;
const shanghai = (time) => new Date(time + 8 * hour).toISOString();
export const shanghaiDay = (time = Date.now()) => shanghai(time).slice(0, 10);
export const shanghaiMinute = (time = Date.now()) => shanghai(time).slice(11, 16);
export const dayStart = (date) => Date.parse(date + 'T00:00:00+08:00');

export function isQuiet(settings = {}, time = Date.now()) {
  const { enabled, start, end } = settings.quietHours ?? {};
  if (!enabled || start === end) return false;
  const minute = shanghaiMinute(time);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function notificationSilent(settings, category, time = Date.now()) {
  if (settings.notificationPopups?.[category] === false) return true;
  // 通知分级：异常通知可设置为绕过免打扰时段（分类开关仍然有效）。
  if (category === 'abnormal' && settings.abnormalBypassQuiet) return false;
  return isQuiet(settings, time);
}
