import { addEntry, inspectionState, latestInspection, saveProject } from './store.js'

const minute = 60_000
const hour = 60 * minute
const shanghaiTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
})

export function scanProjectReminders({ db, settings, notify, now = Date.now() }) {
  const startLead = Number(settings.startReminderMinutes ?? 30) * minute
  const pending = db.prepare(`
    SELECT id,name,plannedStart,demo FROM test_projects
    WHERE status='pending' AND deletedAt IS NULL AND plannedStart<=? AND startReminderSentAt IS NULL
  `).all(now + startLead)
  const markStartedReminder = db.prepare(`
    UPDATE test_projects SET startReminderSentAt=? WHERE id=? AND status='pending' AND startReminderSentAt IS NULL
  `)
  const sendStartReminder = db.transaction(project => {
    if (!markStartedReminder.run(now, project.id).changes) return
    notify({
      key: `${project.demo ? 'demo:' : ''}test:${project.id}:start`,
      category: 'test',
      link: `#/projects/${project.id}`,
      title: '试验该开始了',
      body: `${project.name}计划于${shanghaiTime.format(project.plannedStart ?? now)}开始，请提前检查设备与样品。`,
    })
  })
  for (const project of pending) sendStartReminder(project)

  const active = db.prepare(`
    SELECT * FROM test_projects
    WHERE status IN ('running','abnormal') AND deletedAt IS NULL AND actualStart IS NOT NULL AND actualEnd IS NULL
  `).all()
  const lead = Number(settings.endReminderMinutes ?? 30) * minute
  for (const project of active) {
    const { id, name, plannedEnd, actualStart } = project
    const send = (key, title, body, category = 'test') => notify({
      key: `${project.demo ? 'demo:' : ''}test:${id}:${actualStart}:${key}`,
      category,
      link: `#/projects/${id}`,
      title,
      body,
    })
    if (plannedEnd != null && now >= plannedEnd) {
      const interval = Math.floor((now - plannedEnd) / (2 * hour))
      send(`overdue:${plannedEnd}:${interval}`, '试验超时', `${name}已超过计划结束时间，请检查并记录。`, 'abnormal')
    } else if (plannedEnd != null && lead > 0 && now >= plannedEnd - lead) {
      send(`due:${plannedEnd}`, '试验即将结束', `${name}计划于${shanghaiTime.format(plannedEnd)}结束。`)
    }

    const inspection = inspectionState({ ...project, lastInspectionAt: latestInspection(db, project, now) }, settings)
    if (inspection) {
      const interval = Math.floor((now - inspection.previous) / inspection.interval)
      if (interval >= 1) {
        send(`inspection:${inspection.previous}:${inspection.interval}:${interval}`,
          '巡检时间已到', `${name}需要巡检，请补充巡检记录。`)
      }
    }
  }
}

export function seedProjects(db, now = Date.now()) {
  if (db.prepare('SELECT 1 FROM test_projects WHERE demo = 1 LIMIT 1').get()) return
  db.transaction(() => {
    const first = saveProject(db, {
      name: '示例干热工作',
      type: '干热工作',
      condition: '55℃，24 小时',
      criterion: '示例条件下持续运行，按记录核对状态。',
      notes: '虚构演示数据，仅供验收。',
      plannedStart: now - 8 * hour,
      plannedEnd: now + 16 * hour,
      actualStart: now - 8 * hour,
      inspectionIntervalHours: 4,
      status: 'running',
      samples: [{ model: '示例逆变器 A', sn: 'DEMO-001' }, { model: '示例逆变器 A', sn: 'DEMO-002' }],
    }, undefined, now, true)
    const second = saveProject(db, {
      name: '示例恒定湿热',
      type: '恒定湿热',
      condition: '70℃，相对湿度 85%',
      notes: '虚构演示数据，仅供验收。',
      plannedStart: now - 26 * hour,
      plannedEnd: now - 2 * hour,
      actualStart: now - 26 * hour,
      inspectionIntervalHours: 0,
      status: 'abnormal',
      samples: [{ model: '示例逆变器 B', sn: 'DEMO-003' }],
    }, undefined, now, true)
    addEntry(db, first, { type: 'start', content: '示例样品入箱，开始记录。', timestamp: now - 8 * hour }, [], now)
    addEntry(db, first, { type: 'inspection', content: '示例巡检，运行状态稳定。', timestamp: now - hour }, [], now)
    addEntry(db, second, {
      type: 'abnormal',
      content: '示例现象：外观检查发现凝露，已安排复核。',
      timestamp: now - hour,
      markAbnormal: 1,
      severity: 'concern',
    }, [], now)
  })()
}
