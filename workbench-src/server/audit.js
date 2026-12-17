// 操作日志：记录工作台与智能体对数据的关键写操作，便于事后倒查。
export function recordAudit(db, actor, action, target = '', detail = '') {
  try {
    db.prepare('INSERT INTO audit_log (ts, actor, action, target, detail) VALUES (?,?,?,?,?)')
      .run(Date.now(), String(actor).slice(0, 40), String(action).slice(0, 40), String(target).slice(0, 120), String(detail).slice(0, 300));
  } catch { /* 日志失败不阻断主流程 */ }
}

export function listAudit(db, limit = 100) {
  return db.prepare('SELECT id, ts, actor, action, target, detail FROM audit_log ORDER BY id DESC LIMIT ?')
    .all(Math.min(Math.max(Number(limit) || 100, 1), 300));
}
