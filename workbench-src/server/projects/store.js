const presetTypes = [
  '低温贮存', '低温工作', '干热贮存', '干热工作', '恒定湿热', '交变湿热', '温度变化',
]

export const projectStatuses = ['pending', 'running', 'completed', 'abnormal', 'cancelled']
export const entryTypes = ['start', 'inspection', 'abnormal', 'handling', 'note', 'end']
export const severities = ['concern', 'abnormal', 'serious']
export const issueStatuses = ['open', 'working', 'closed']
export const hourMs = 3_600_000

export function setupProjects(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_types (
      name TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS test_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL REFERENCES project_types(name),
      condition TEXT NOT NULL DEFAULT '',
      criterion TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      plannedStart INTEGER,
      plannedEnd INTEGER,
      actualStart INTEGER,
      actualEnd INTEGER,
      status TEXT NOT NULL CHECK (status IN ('pending','running','completed','abnormal','cancelled')),
      inspectionIntervalHours REAL,
      demo INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS test_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      projectId INTEGER NOT NULL REFERENCES test_projects(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      sn TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS timeline_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      projectId INTEGER NOT NULL REFERENCES test_projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('start','inspection','abnormal','handling','note','end')),
      timestamp INTEGER NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      issueId INTEGER REFERENCES issues(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      projectId INTEGER NOT NULL REFERENCES test_projects(id) ON DELETE CASCADE,
      entryId INTEGER NOT NULL UNIQUE REFERENCES timeline_entries(id) ON DELETE CASCADE,
      phenomenon TEXT NOT NULL DEFAULT '',
      handling TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL CHECK (severity IN ('concern','abnormal','serious')),
      status TEXT NOT NULL CHECK (status IN ('open','working','closed')),
      affectsConclusion INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      projectId INTEGER NOT NULL REFERENCES test_projects(id) ON DELETE CASCADE,
      entryId INTEGER NOT NULL REFERENCES timeline_entries(id) ON DELETE CASCADE,
      fileName TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      thumbnailPath TEXT NOT NULL UNIQUE,
      mimeType TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      createdAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_test_samples_project ON test_samples(projectId, id);
    CREATE INDEX IF NOT EXISTS idx_timeline_project ON timeline_entries(projectId, timestamp DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_timeline_issue ON timeline_entries(issueId);
    CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(projectId, id);
    CREATE INDEX IF NOT EXISTS idx_photos_project ON photos(projectId, entryId);
    CREATE INDEX IF NOT EXISTS idx_photos_entry ON photos(entryId);
  `)
  db.transaction(() => {
    // v1 已有数据时，仅追加可空或带默认值的字段。
    const migrations = {
      test_projects: { taskId: 'INTEGER', conclusion: "TEXT NOT NULL DEFAULT ''", startReminderSentAt: 'INTEGER', deletedAt: 'INTEGER', chamberId: 'INTEGER' },
      timeline_entries: { editedAt: 'INTEGER', deletedAt: 'INTEGER', generatedHandling: 'INTEGER NOT NULL DEFAULT 0' },
      photos: { previewPath: 'TEXT', uploadKey: 'TEXT' },
    }
    for (const [table, additions] of Object.entries(migrations)) {
      const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name))
      for (const [column, definition] of Object.entries(additions)) {
        if (!existing.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
      }
    }
    if (!db.prepare('PRAGMA table_info(issues)').all().some(column => column.name === 'category')) {
      db.exec("ALTER TABLE issues ADD COLUMN category TEXT NOT NULL DEFAULT '其他'")
      const update = db.prepare('UPDATE issues SET category=? WHERE id=?')
      for (const issue of db.prepare('SELECT id, phenomenon FROM issues').all()) {
        update.run(classifyIssue(issue.phenomenon), issue.id)
      }
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS chambers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        location TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        createdAt INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS project_series (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        projectId INTEGER NOT NULL REFERENCES test_projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        columnsJson TEXT NOT NULL,
        pointsJson TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL REFERENCES project_types(name),
        condition TEXT NOT NULL,
        criterion TEXT NOT NULL,
        inspectionIntervalHours REAL,
        samples TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS test_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '综合',
        model TEXT NOT NULL DEFAULT '',
        sn TEXT NOT NULL DEFAULT '',
        criterion TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        deletedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_projects_task ON test_projects(taskId) WHERE deletedAt IS NULL;
      CREATE TABLE IF NOT EXISTS sample_library (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model TEXT NOT NULL,
        sn TEXT NOT NULL,
        UNIQUE(model, sn)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_upload ON photos(entryId, uploadKey) WHERE uploadKey IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_samples_identity ON test_samples(model,sn,projectId);
      CREATE INDEX IF NOT EXISTS idx_projects_start_reminder ON test_projects(plannedStart)
        WHERE status = 'pending' AND startReminderSentAt IS NULL;
      CREATE INDEX IF NOT EXISTS idx_active_inspections ON timeline_entries(projectId,timestamp DESC)
        WHERE type = 'inspection' AND deletedAt IS NULL;
      INSERT OR IGNORE INTO sample_library(model,sn)
        SELECT DISTINCT s.model,s.sn FROM test_samples s JOIN test_projects p ON p.id=s.projectId WHERE p.demo=0;
    `)
    const insert = db.prepare('INSERT OR IGNORE INTO project_types(name) VALUES (?)')
    for (const type of presetTypes) insert.run(type)
  })()
}

const issueCategoryRules = [
  ['温度', /温度|过热|过温|高温|低温|温升|热/],
  ['湿度', /湿度|凝露|水汽|进水|潮湿|湿/],
  ['电气', /电压|电流|短路|断路|绝缘|漏电|跳闸|报警|故障代码|保护|功率/],
  ['外观', /外观|裂纹|变形|变色|生锈|腐蚀|鼓包|破损|划痕/],
  ['功能', /功能|启动|停机|死机|重启|通讯|通信|显示|风扇|噪音|异响|运行/],
]
export const taskCategories = ['环境可靠性', '机械可靠性', '综合']

function validateTask(input, current = {}) {
  const value = key => Object.hasOwn(input, key) ? input[key] : current[key]
  return {
    name: textField(value('name'), '任务名称', 160, true),
    category: enumField(value('category') ?? '综合', taskCategories, '任务类别'),
    model: textField(value('model') ?? '', '样品型号', 100),
    sn: textField(value('sn') ?? '', '样品 SN', 100),
    criterion: textField(value('criterion') ?? '', '判定依据', 8000),
    notes: textField(value('notes') ?? '', '备注', 8000),
  }
}

function taskChildren(db, taskId) {
  return db.prepare(`
    SELECT id,name,type,status,plannedStart,plannedEnd,actualStart,actualEnd,taskId,condition
    FROM test_projects WHERE taskId=? AND deletedAt IS NULL ORDER BY plannedStart IS NULL, plannedStart, id
  `).all(taskId)
}

function taskDto(db, task, withChildren = false) {
  const children = taskChildren(db, task.id)
  const done = children.filter(child => child.status === 'completed').length
  return {
    ...task,
    childCount: children.length,
    completedCount: done,
    runningCount: children.filter(child => child.status === 'running').length,
    abnormalCount: children.filter(child => child.status === 'abnormal').length,
    progressPercent: children.length ? Math.round(done / children.length * 100) : 0,
    ...(withChildren ? { children } : {}),
  }
}

export function getTask(db, id) {
  const task = db.prepare('SELECT * FROM test_tasks WHERE id=? AND deletedAt IS NULL').get(id)
  if (!task) throw httpError(404, '测试任务不存在')
  return task
}

export function listTasks(db) {
  return db.prepare('SELECT * FROM test_tasks WHERE deletedAt IS NULL ORDER BY updatedAt DESC, id DESC').all()
    .map(task => taskDto(db, task))
}

export function taskDetail(db, id) {
  return taskDto(db, getTask(db, id), true)
}

export function saveTask(db, input, current, now = Date.now()) {
  const row = validateTask(input, current)
  if (current?.id == null) {
    return db.prepare(`INSERT INTO test_tasks(name,category,model,sn,criterion,notes,createdAt,updatedAt)
      VALUES (@name,@category,@model,@sn,@criterion,@notes,@now,@now)`).run({ ...row, now }).lastInsertRowid
  }
  db.prepare(`UPDATE test_tasks SET name=@name,category=@category,model=@model,sn=@sn,
    criterion=@criterion,notes=@notes,updatedAt=@now WHERE id=@id`).run({ ...row, now, id: current.id })
  return current.id
}

export function deleteTask(db, id, now = Date.now()) {
  const task = getTask(db, id)
  db.transaction(() => {
    db.prepare('UPDATE test_projects SET taskId=NULL WHERE taskId=?').run(task.id)
    db.prepare('UPDATE test_tasks SET deletedAt=?, updatedAt=? WHERE id=?').run(now, now, task.id)
  })()
  return task
}

export function classifyIssue(text) {
  for (const [name, pattern] of issueCategoryRules) if (pattern.test(text || '')) return name
  return '其他'
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

export function textField(value, label, limit, required = false) {
  if (typeof value !== 'string') throw httpError(400, `${label}必须为文本`)
  const normalized = value.trim()
  if (required && !normalized) throw httpError(400, `请填写${label}`)
  if (normalized.length > limit) throw httpError(400, `${label}最多 ${limit} 个字符`)
  return normalized
}

export function timestampField(value, label) {
  if (value == null || value === '') return null
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 253402300799999) {
    throw httpError(400, `${label}须为有效的 UTC 毫秒时间戳`)
  }
  return parsed
}

export function enumField(value, options, label) {
  if (!options.includes(value)) throw httpError(400, `${label}无效`)
  return value
}

export function boolField(value, label) {
  if (value === true || value === 'true' || value === 1 || value === '1') return 1
  if (value === false || value === 'false' || value === 0 || value === '0') return 0
  throw httpError(400, `${label}须为是或否`)
}

function inspectionInterval(value) {
  if (value == null || value === '') return null
  if (!['string', 'number'].includes(typeof value)) throw httpError(400, '巡检间隔无效')
  const hours = Number(value)
  if (hours === 0) return 0
  if (!Number.isFinite(hours) || hours < 1 / 60 || hours > 8760) {
    throw httpError(400, '巡检间隔须设为 0，或介于 1 分钟和 8760 小时之间')
  }
  return hours
}

function validateSamples(value) {
  if (!Array.isArray(value) || value.length > 200) throw httpError(400, '每个试验最多可添加 200 台样品')
  return value.map(sample => ({
    model: textField(sample?.model, '样品型号', 100, true),
    sn: textField(sample?.sn, '样品 SN', 100, true),
  }))
}

function validateProject(input, current = {}) {
  const value = key => Object.hasOwn(input, key) ? input[key] : current[key]
  const row = {
    name: textField(value('name'), '项目名称', 160, true),
    type: textField(value('type'), '试验类型', 60, true),
    condition: textField(value('condition') ?? '', '试验条件', 4000),
    criterion: textField(value('criterion') ?? '', '判定依据', 8000),
    notes: textField(value('notes') ?? '', '备注', 8000),
    conclusion: textField(value('conclusion') ?? '', '试验小结', 8000),
    plannedStart: timestampField(value('plannedStart'), '计划开始时间'),
    plannedEnd: timestampField(value('plannedEnd'), '计划结束时间'),
    actualStart: timestampField(value('actualStart'), '实际开始时间'),
    actualEnd: timestampField(value('actualEnd'), '实际结束时间'),
    inspectionIntervalHours: inspectionInterval(value('inspectionIntervalHours')),
    status: enumField(value('status') ?? 'pending', projectStatuses, '项目状态'),
    chamberId: value('chamberId') == null || value('chamberId') === '' ? null : Number(value('chamberId')),
    taskId: value('taskId') == null || value('taskId') === '' ? null : Number(value('taskId')),
  }
  if (row.chamberId !== null && (!Number.isSafeInteger(row.chamberId) || row.chamberId < 1)) {
    throw httpError(400, '温箱无效')
  }
  if (row.taskId !== null && (!Number.isSafeInteger(row.taskId) || row.taskId < 1)) {
    throw httpError(400, '测试任务无效')
  }
  if (row.plannedStart != null && row.plannedEnd != null && row.plannedEnd < row.plannedStart) {
    throw httpError(400, '计划结束时间须晚于或等于计划开始时间')
  }
  if (row.actualEnd != null && (row.actualStart == null || row.actualEnd < row.actualStart)) {
    throw httpError(400, '实际结束时间须晚于或等于实际开始时间')
  }
  if (['running', 'abnormal'].includes(row.status) && (row.actualStart == null || row.actualEnd != null)) {
    throw httpError(400, '进行中或有异常的试验需要实际开始时间，并且尚未结束')
  }
  if (row.status === 'completed' && row.actualEnd == null) {
    throw httpError(400, '已完成的试验需要实际开始和结束时间')
  }
  if (row.status === 'pending' && row.actualStart != null) {
    throw httpError(400, '未开始的试验不能填写实际开始或结束时间')
  }
  const samples = Object.hasOwn(input, 'samples') ? validateSamples(input.samples) : undefined
  return { row, samples }
}

export function getProject(db, id) {
  const row = db.prepare('SELECT * FROM test_projects WHERE id = ?').get(id)
  if (!row) throw httpError(404, '试验项目不存在')
  return row
}

function replaceSamples(db, projectId, samples, demo) {
  db.prepare('DELETE FROM test_samples WHERE projectId = ?').run(projectId)
  const insert = db.prepare('INSERT INTO test_samples(projectId, model, sn) VALUES (?, ?, ?)')
  const catalog = db.prepare('INSERT OR IGNORE INTO sample_library(model, sn) VALUES (?, ?)')
  for (const sample of samples) {
    insert.run(projectId, sample.model, sample.sn)
    if (!demo) catalog.run(sample.model, sample.sn)
  }
}

export function saveProject(db, input, current, now = Date.now(), demo = false) {
  const { row, samples } = validateProject(input, current)
  if (row.taskId != null && !db.prepare('SELECT id FROM test_tasks WHERE id=? AND deletedAt IS NULL').get(row.taskId)) {
    throw httpError(400, '测试任务不存在')
  }
  // 温箱占用冲突：同一温箱在计划时段内已有未结束试验时拦截（forceChamber 可越过）。
  const scheduleTouched = Object.hasOwn(input, 'plannedStart') || Object.hasOwn(input, 'plannedEnd') || Object.hasOwn(input, 'chamberId')
  if (!demo && scheduleTouched && !input.forceChamber && row.chamberId != null && row.plannedStart != null && row.plannedEnd != null
    && ['pending', 'running', 'abnormal'].includes(row.status)) {
    const clash = db.prepare(`
      SELECT name FROM test_projects
      WHERE chamberId=? AND deletedAt IS NULL AND id<>? AND status IN ('pending','running','abnormal')
        AND plannedStart IS NOT NULL AND plannedEnd IS NOT NULL AND plannedStart<? AND ?<plannedEnd
      LIMIT 1
    `).get(row.chamberId, current?.id ?? -1, row.plannedEnd, row.plannedStart)
    if (clash) {
      const chamber = db.prepare('SELECT name FROM chambers WHERE id=?').get(row.chamberId)
      throw httpError(409, `温箱「${chamber?.name ?? ''}」在该时段已被试验「${clash.name}」占用`)
    }
  }
  return db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO project_types(name) VALUES (?)').run(row.type)
    let id = current?.id
    if (id == null) {
      id = db.prepare(`
        INSERT INTO test_projects(
          name,type,condition,criterion,notes,conclusion,plannedStart,plannedEnd,actualStart,actualEnd,
          inspectionIntervalHours,status,demo,createdAt,updatedAt,chamberId,taskId
        ) VALUES (
          @name,@type,@condition,@criterion,@notes,@conclusion,@plannedStart,@plannedEnd,@actualStart,@actualEnd,
          @inspectionIntervalHours,@status,@demo,@now,@now,@chamberId,@taskId
        )
      `).run({ ...row, demo: Number(demo), now }).lastInsertRowid
    } else {
      db.prepare(`
        UPDATE test_projects SET name=@name,type=@type,condition=@condition,criterion=@criterion,
          notes=@notes,conclusion=@conclusion,
          plannedStart=@plannedStart,plannedEnd=@plannedEnd,actualStart=@actualStart,actualEnd=@actualEnd,
          inspectionIntervalHours=@inspectionIntervalHours,status=@status,updatedAt=@now,chamberId=@chamberId,taskId=@taskId
        WHERE id=@id
      `).run({ ...row, now, id })
    }
    if (samples) replaceSamples(db, id, samples, current?.demo ?? demo)
    return id
  })()
}

export function changeProjectState(db, projectId, action, input, now = Date.now()) {
  const current = getProject(db, projectId)
  const isStart = action === 'start'
  if (isStart && current.status !== 'pending') throw httpError(409, '只能开始未开始的试验')
  if (!isStart && !['running', 'abnormal'].includes(current.status)) {
    throw httpError(409, '只能结束进行中或有异常的试验')
  }
  const timestamp = timestampField(input.timestamp, '记录时间') ?? now
  const content = textField(input.content ?? (isStart ? '开始试验' : '结束试验'), '记录内容', 8000)
  const fields = isStart
    ? { status: 'running', actualStart: timestamp }
    : {
        status: 'completed', actualEnd: timestamp,
        conclusion: input.conclusion ?? (current.conclusion || conclusionDraft(db, projectId, timestamp)),
      }
  return db.transaction(() => {
    saveProject(db, fields, current, now)
    db.prepare('INSERT INTO timeline_entries(projectId,type,timestamp,content) VALUES (?,?,?,?)')
      .run(current.id, action, timestamp, content)
  })()
}

function photoDto(photo) {
  const { id, projectId, entryId, fileName, mimeType, width, height, createdAt } = photo
  const base = `/api/projects/${projectId}/photos/${id}`
  return {
    id, projectId, entryId, fileName, mimeType, width, height, createdAt,
    archivePath: `photos/${photo.path}`,
    originalUrl: `${base}/original`,
    previewUrl: `${base}/${photo.previewPath ? 'preview' : 'original'}`,
    thumbnailUrl: `${base}/thumbnail`,
  }
}

function groupBy(rows, key) {
  const groups = new Map()
  for (const row of rows) {
    const value = row[key]
    if (groups.has(value)) groups.get(value).push(row)
    else groups.set(value, [row])
  }
  return groups
}

function projectDto(project) {
  const { startReminderSentAt, lastInspectionAt, issueCount, ...data } = project
  return { ...data, demo: Boolean(data.demo) }
}

export function inspectionState(project, settings = {}) {
  if (!['running', 'abnormal'].includes(project.status) || project.actualStart == null || project.actualEnd != null) {
    return null
  }
  const hours = Number(project.inspectionIntervalHours ?? settings.defaultInspectionHours ?? 4)
  if (!Number.isFinite(hours) || hours <= 0) return null
  const interval = Math.max(1, Math.round(hours * hourMs))
  const previous = project.lastInspectionAt ?? project.actualStart
  return { interval, previous, next: previous + interval }
}

export function latestInspection(db, project, now) {
  if (project.actualStart == null) return null
  return db.prepare(`
    SELECT MAX(timestamp) AS timestamp FROM timeline_entries
    WHERE projectId = ? AND type = 'inspection' AND deletedAt IS NULL AND timestamp BETWEEN ? AND ?
  `).get(project.id, project.actualStart, now).timestamp
}

export function listProjects(db, settings, now = Date.now()) {
  const samples = groupBy(db.prepare('SELECT * FROM test_samples ORDER BY id').all(), 'projectId')
  return db.prepare(`
    SELECT p.*, (
      SELECT MAX(t.timestamp) FROM timeline_entries t
      WHERE t.projectId=p.id AND t.type='inspection' AND t.deletedAt IS NULL AND t.timestamp BETWEEN p.actualStart AND ?
    ) AS lastInspectionAt
    FROM test_projects p WHERE p.deletedAt IS NULL ORDER BY p.updatedAt DESC, p.id DESC
  `).all(now).map(project => ({
    ...projectDto(project),
    nextInspectionAt: inspectionState(project, settings)?.next ?? null,
    samples: samples.get(project.id) ?? [],
  }))
}

function visibleIssueHandling(issue, entries) {
  let notes = issue.handling
  const appended = []
  for (const entry of entries) {
    if (entry.type !== 'handling' || entry.id === issue.entryId || !entry.content) continue
    if (entry.generatedHandling && entry.deletedAt == null) appended.push(entry.content)
    if (!entry.generatedHandling && entry.deletedAt != null) {
      // v1 曾把处理记录拼入问题正文，导出时从快照里移除对应原文，保留数据库留痕。
      const piece = `\n${entry.content}\n`
      const wrapped = `\n${notes}\n`
      const offset = wrapped.lastIndexOf(piece)
      if (offset >= 0) notes = (wrapped.slice(0, offset + 1) + wrapped.slice(offset + piece.length)).trim()
    }
  }
  return [notes, ...appended].filter(Boolean).join('\n').slice(-32000)
}

export function projectDetail(db, id, settings, now = Date.now()) {
  const project = getProject(db, id)
  const samples = db.prepare('SELECT * FROM test_samples WHERE projectId = ? ORDER BY id').all(id)
  const photos = db.prepare(`
    SELECT p.* FROM photos p JOIN timeline_entries t ON t.id=p.entryId
    WHERE p.projectId=? AND t.deletedAt IS NULL ORDER BY p.createdAt, p.rowid
  `).all(id).map(photoDto)
  const entryPhotos = groupBy(photos, 'entryId')
  const entries = db.prepare(
    'SELECT * FROM timeline_entries WHERE projectId = ? ORDER BY timestamp DESC, id DESC',
  ).all(id)
  const orderedIssueEntries = groupBy(entries.slice().reverse(), 'issueId')
  const issues = db.prepare(`
    SELECT i.* FROM issues i JOIN timeline_entries t ON t.id=i.entryId
    WHERE i.projectId=? AND t.deletedAt IS NULL ORDER BY i.createdAt DESC, i.id DESC
  `).all(id)
    .map(issue => ({
      ...issue,
      handling: visibleIssueHandling(issue, orderedIssueEntries.get(issue.id) ?? []),
      affectsConclusion: Boolean(issue.affectsConclusion),
      photos: (orderedIssueEntries.get(issue.id) ?? []).flatMap(entry => entryPhotos.get(entry.id) ?? []),
    }))
  const visibleIssueIds = new Set(issues.map(issue => issue.id))
  const timeline = entries.filter(entry => entry.deletedAt == null)
    .map(({ deletedAt, generatedHandling, ...entry }) => ({
      ...entry,
      issueId: visibleIssueIds.has(entry.issueId) ? entry.issueId : null,
      photos: entryPhotos.get(entry.id) ?? [],
    }))
  const chamberName = project.chamberId != null
    ? db.prepare('SELECT name FROM chambers WHERE id=?').get(project.chamberId)?.name ?? null : null
  const inspection = inspectionState({ ...project, lastInspectionAt: latestInspection(db, project, now) }, settings)
  return {
    ...projectDto(project), chamberName, nextInspectionAt: inspection?.next ?? null,
    deletedTimelineCount: entries.length - timeline.length, samples, timeline, issues, photos,
  }
}

function getIssue(db, projectId, issueId) {
  const issue = db.prepare(`
    SELECT i.* FROM issues i JOIN timeline_entries t ON t.id=i.entryId
    WHERE i.projectId=? AND i.id=? AND t.deletedAt IS NULL
  `).get(projectId, issueId)
  if (!issue) throw httpError(404, '问题记录不存在')
  return issue
}

export function parseEntry(input, photoCount) {
  const type = enumField(input.type ?? 'note', entryTypes, '记录类型')
  const content = textField(input.content ?? '', '记录内容', 8000)
  const pendingPhotos = input.pendingPhotos == null ? 0 : boolField(input.pendingPhotos, '待上传照片')
  if (!content && photoCount === 0 && !pendingPhotos) throw httpError(400, '请填写记录内容或添加照片')
  const timestamp = timestampField(input.timestamp, '记录时间') ?? Date.now()
  const markAbnormal = input.markAbnormal == null ? 0 : boolField(input.markAbnormal, '标记项目异常')
  const issueId = input.issueId == null || input.issueId === '' ? null : Number(input.issueId)
  if (issueId != null && (!Number.isSafeInteger(issueId) || issueId <= 0 || type !== 'handling')) {
    throw httpError(400, '关联问题仅可用于处理记录')
  }
  const severity = input.severity ? enumField(input.severity, severities, '严重程度') : null
  const issueStatus = input.issueStatus ? enumField(input.issueStatus, issueStatuses, '处理状态') : null
  const affectsConclusion = input.affectsConclusion == null
    ? null
    : boolField(input.affectsConclusion, '影响结论')
  return { type, content, timestamp, markAbnormal, issueId, severity, issueStatus, affectsConclusion }
}

function attachIssue(db, projectId, entryId, entry, now) {
  if (!['abnormal', 'handling'].includes(entry.type)) return null
  if (entry.issueId != null) {
    const issue = getIssue(db, projectId, entry.issueId)
    const status = entry.issueStatus ?? (issue.status === 'open' ? 'working' : issue.status)
    db.prepare(`
      UPDATE issues SET status = ?, severity = ?, affectsConclusion = ?, updatedAt = ? WHERE id = ?
    `).run(status, entry.severity ?? issue.severity, entry.affectsConclusion ?? issue.affectsConclusion,
      now, issue.id)
    return issue.id
  }
  const isAbnormal = entry.type === 'abnormal'
  const phenomenon = isAbnormal ? entry.content || '照片记录' : '处理记录'
  return db.prepare(`
    INSERT INTO issues(projectId,entryId,phenomenon,handling,severity,status,affectsConclusion,createdAt,updatedAt,category)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(projectId, entryId, phenomenon,
    isAbnormal ? '' : entry.content, entry.severity ?? (isAbnormal ? 'abnormal' : 'concern'),
    entry.issueStatus ?? (isAbnormal ? 'open' : 'working'), entry.affectsConclusion ?? 0, now, now,
    classifyIssue(phenomenon)).lastInsertRowid
}

export function addEntry(db, projectId, entry, photos, now = Date.now()) {
  return db.transaction(() => {
    const project = getProject(db, projectId)
    if (entry.type === 'abnormal' && entry.markAbnormal && !['running', 'abnormal'].includes(project.status)) {
      throw httpError(409, '进行中的试验可通过异常记录标记为有异常')
    }
    const { lastInsertRowid: entryId } = db.prepare(
      'INSERT INTO timeline_entries(projectId,type,timestamp,content) VALUES (?,?,?,?)',
    ).run(project.id, entry.type, entry.timestamp, entry.content)
    const issueId = attachIssue(db, project.id, entryId, entry, now)
    if (issueId != null) {
      db.prepare('UPDATE timeline_entries SET issueId=?, generatedHandling=? WHERE id=?')
        .run(issueId, Number(entry.type === 'handling' && entry.issueId != null), entryId)
    }
    for (const photo of photos) insertPhoto(db, project.id, entryId, photo, now)
    const status = entry.type === 'abnormal' && entry.markAbnormal ? 'abnormal' : project.status
    db.prepare('UPDATE test_projects SET status = ?, updatedAt = ? WHERE id = ?').run(status, now, project.id)
    return entryId
  })()
}

function insertPhoto(db, projectId, entryId, photo, now, uploadKey = null) {
  db.prepare(`
    INSERT INTO photos(id,projectId,entryId,fileName,path,thumbnailPath,previewPath,mimeType,width,height,createdAt,uploadKey)
    VALUES (@id,@projectId,@entryId,@fileName,@path,@thumbnailPath,@previewPath,@mimeType,@width,@height,@createdAt,@uploadKey)
  `).run({ previewPath: null, ...photo, projectId, entryId, createdAt: now, uploadKey })
}

function currentEntry(db, projectId, entryId) {
  const entry = db.prepare('SELECT * FROM timeline_entries WHERE projectId=? AND id=? AND deletedAt IS NULL')
    .get(projectId, entryId)
  if (!entry) throw httpError(404, '时间轴记录不存在')
  return entry
}

export function uploadKeyField(value) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(value)) {
    throw httpError(400, '上传标识无效')
  }
  return value
}

export function photoUploadNeeded(db, projectId, entryId, uploadKey) {
  const entry = currentEntry(db, projectId, entryId)
  if (uploadKey && db.prepare('SELECT id FROM photos WHERE entryId=? AND uploadKey=?').get(entry.id, uploadKey)) {
    return false
  }
  if (db.prepare('SELECT COUNT(*) AS count FROM photos WHERE entryId=?').get(entry.id).count >= 8) {
    throw httpError(400, '每条记录最多添加 8 张照片')
  }
  return true
}

export function addEntryPhoto(db, projectId, entryId, photo, uploadKey, now = Date.now()) {
  return db.transaction(() => {
    // 同一个上传请求重发时复用先到的提交，也防止并行重试超过照片上限。
    if (!photoUploadNeeded(db, projectId, entryId, uploadKey)) return false
    insertPhoto(db, projectId, entryId, photo, now, uploadKey)
    db.prepare('UPDATE test_projects SET updatedAt=? WHERE id=?').run(now, projectId)
    return true
  })()
}

export function deletePhoto(db, projectId, photoId, now = Date.now()) {
  db.transaction(() => {
    const result = db.prepare(`
      DELETE FROM photos WHERE projectId=? AND id=?
      AND entryId IN (SELECT id FROM timeline_entries WHERE projectId=? AND deletedAt IS NULL)
    `).run(projectId, photoId, projectId)
    if (!result.changes) throw httpError(404, '照片不存在')
    db.prepare('UPDATE test_projects SET updatedAt=? WHERE id=?').run(now, projectId)
  })()
}

export function deleteEntry(db, projectId, entryId, now = Date.now()) {
  db.transaction(() => {
    const entry = currentEntry(db, projectId, entryId)
    db.prepare('UPDATE timeline_entries SET deletedAt=? WHERE id=?').run(now, entry.id)
    db.prepare('UPDATE test_projects SET updatedAt=? WHERE id=?').run(now, projectId)
  })()
}

export function updateEntry(db, projectId, entryId, input, now = Date.now()) {
  const entry = currentEntry(db, projectId, entryId)
  const timestamp = timestampField(input.timestamp, '记录时间') ?? entry.timestamp
  const content = input.content == null ? entry.content : textField(input.content, '记录内容', 8000)
  if (timestamp === entry.timestamp && content === entry.content) return
  if (!content && entry.content && !db.prepare('SELECT id FROM photos WHERE entryId = ? LIMIT 1').get(entry.id)) {
    throw httpError(400, '请填写记录内容')
  }
  db.transaction(() => {
    db.prepare('UPDATE timeline_entries SET timestamp=?, content=?, editedAt=? WHERE id=?')
      .run(timestamp, content, now, entry.id)
    // 用户尚未单独编辑问题现象时，让其与异常原始记录保持一致。
    if (entry.type === 'abnormal' && entry.issueId != null) {
      db.prepare('UPDATE issues SET phenomenon = ?, updatedAt = ? WHERE id = ? AND phenomenon = ?')
        .run(content || '照片记录', now, entry.issueId, entry.content || '照片记录')
    }
    db.prepare('UPDATE test_projects SET updatedAt = ? WHERE id = ?').run(now, projectId)
  })()
}

export function updateIssue(db, projectId, issueId, input, now = Date.now()) {
  const issue = getIssue(db, projectId, issueId)
  const phenomenon = Object.hasOwn(input, 'phenomenon')
    ? textField(input.phenomenon, '现象', 8000, true)
    : issue.phenomenon
  const related = db.prepare('SELECT * FROM timeline_entries WHERE issueId=? ORDER BY timestamp,id').all(issue.id)
  const visibleHandling = visibleIssueHandling(issue, related)
  const handling = Object.hasOwn(input, 'handling') ? textField(input.handling, '处理过程', 32000) : visibleHandling
  const severity = enumField(input.severity ?? issue.severity, severities, '严重程度')
  const status = enumField(input.status ?? issue.status, issueStatuses, '处理状态')
  const affectsConclusion = input.affectsConclusion == null
    ? issue.affectsConclusion
    : boolField(input.affectsConclusion, '影响结论')
  db.transaction(() => {
    if (handling !== visibleHandling) {
      db.prepare('UPDATE timeline_entries SET generatedHandling=0 WHERE issueId=? AND deletedAt IS NULL').run(issue.id)
    }
    db.prepare(`
      UPDATE issues SET phenomenon=?,handling=?,severity=?,status=?,affectsConclusion=?,updatedAt=? WHERE id=?
    `).run(phenomenon, handling === visibleHandling ? issue.handling : handling, severity, status,
      affectsConclusion, now, issue.id)
    db.prepare('UPDATE test_projects SET updatedAt = ? WHERE id = ?').run(now, projectId)
  })()
}

const shortDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const nodeLabels = { start: '开始', end: '结束', inspection: '巡检', abnormal: '异常', handling: '处理', note: '备注' }
const severityLabels = { concern: '关注', abnormal: '异常', serious: '严重' }

export function conclusionDraft(db, projectId, timestamp = Date.now()) {
  const project = getProject(db, projectId)
  const end = project.actualEnd ?? timestamp
  const minutes = project.actualStart == null ? null : Math.max(0, Math.floor((end - project.actualStart) / 60_000))
  const duration = minutes == null ? '待确认' : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
  const counts = db.prepare(`
    SELECT COUNT(*) AS records, SUM(CASE WHEN type='abnormal' THEN 1 ELSE 0 END) AS abnormal
    FROM timeline_entries WHERE projectId=? AND deletedAt IS NULL
  `).get(projectId)
  const highest = db.prepare(`
    SELECT i.severity FROM issues i JOIN timeline_entries t ON t.id=i.entryId
    WHERE i.projectId=? AND t.deletedAt IS NULL AND t.type='abnormal'
    ORDER BY CASE i.severity WHEN 'serious' THEN 3 WHEN 'abnormal' THEN 2 ELSE 1 END DESC LIMIT 1
  `).get(projectId)
  const nodes = db.prepare(`
    SELECT type,timestamp,content FROM timeline_entries
    WHERE projectId=? AND deletedAt IS NULL
    ORDER BY CASE type WHEN 'abnormal' THEN 0 WHEN 'handling' THEN 0 WHEN 'start' THEN 1
                      WHEN 'end' THEN 1 WHEN 'inspection' THEN 2 ELSE 3 END, timestamp DESC, id DESC LIMIT 8
  `).all(projectId).sort((a, b) => a.timestamp - b.timestamp)
  const lines = [
    `总时长：${duration}`,
    `时间轴：${counts.records} 条`,
    `异常：${counts.abnormal ?? 0} 条，最高严重程度：${severityLabels[highest?.severity] ?? '无'}`,
  ]
  if (nodes.length) {
    lines.push('', '关键节点')
    for (const node of nodes) {
      const snippet = node.content.replace(/\s+/g, ' ').slice(0, 180) || '照片记录'
      lines.push(`${shortDateTime.format(node.timestamp)} ${nodeLabels[node.type]}：${snippet}`)
    }
  }
  return lines.join('\n')
}
