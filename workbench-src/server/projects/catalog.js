import { getProject, httpError, listProjects, saveProject, textField } from './store.js'

function templateSource(db, projectId) {
  const { name, type, condition, criterion, inspectionIntervalHours } = getProject(db, projectId)
  const samples = db.prepare('SELECT model,sn FROM test_samples WHERE projectId=? ORDER BY id').all(projectId)
  return { name, type, condition, criterion, inspectionIntervalHours, samples }
}

export function copyProject(db, projectId, input) {
  const source = templateSource(db, projectId)
  const suffix = '（副本）'
  const name = input.name ?? (source.name.slice(0, 160 - suffix.length) + suffix)
  return saveProject(db, { ...source, name })
}

function templateDto(row) {
  return { ...row, samples: JSON.parse(row.samples) }
}

export function saveTemplate(db, projectId, input, now = Date.now()) {
  const source = templateSource(db, projectId)
  const name = textField(input.name ?? source.name, '模板名称', 160, true)
  const { lastInsertRowid: id } = db.prepare(`
    INSERT INTO project_templates(name,type,condition,criterion,inspectionIntervalHours,samples,createdAt)
    VALUES(@name,@type,@condition,@criterion,@inspectionIntervalHours,@samples,@now)
  `).run({ ...source, name, samples: JSON.stringify(source.samples), now })
  return templateDto(db.prepare('SELECT * FROM project_templates WHERE id=?').get(id))
}

export function listTemplates(db) {
  return db.prepare('SELECT * FROM project_templates ORDER BY createdAt DESC,id DESC').all().map(templateDto)
}

export function deleteTemplate(db, id) {
  if (!db.prepare('DELETE FROM project_templates WHERE id=?').run(id).changes) {
    throw httpError(404, '试验模板不存在')
  }
}

export function sampleLibrary(db, q) {
  const search = textField(q ?? '', '样品搜索词', 100)
  return db.prepare(`
    SELECT l.id,l.model,l.sn,(
      SELECT COUNT(DISTINCT s.projectId) FROM test_samples s JOIN test_projects p ON p.id=s.projectId
      WHERE s.model=l.model AND s.sn=l.sn AND p.demo=0
    ) AS projectCount
    FROM sample_library l
    WHERE ?='' OR instr(lower(l.model),lower(?))>0 OR instr(lower(l.sn),lower(?))>0
    ORDER BY l.model COLLATE NOCASE,l.sn COLLATE NOCASE,l.id
  `).all(search, search, search)
}

export function sampleHistory(db, id, settings) {
  const sample = db.prepare('SELECT id,model,sn FROM sample_library WHERE id=?').get(id)
  if (!sample) throw httpError(404, '样品不存在')
  const projects = listProjects(db, settings).filter(project => !project.demo &&
    project.samples.some(candidate => candidate.model === sample.model && candidate.sn === sample.sn))
  return { ...sample, projectCount: projects.length, projects }
}

function monthRange(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw httpError(400, '请选择 YYYY-MM 格式的月份')
  }
  const [year, month] = value.split('-').map(Number)
  if (year < 1970) throw httpError(400, '请选择 1970 年或之后的月份')
  const timezoneOffset = 28_800_000
  return [Date.UTC(year, month - 1, 1) - timezoneOffset, Date.UTC(year, month, 1) - timezoneOffset]
}

export function monthlyProjects(db, month, now = Date.now()) {
  const [first, next] = monthRange(month)
  const overlap = (start, end) => (start ?? end) != null && (start ?? end) < next && (end ?? start) >= first
  const counts = new Map(db.prepare(`
    SELECT i.projectId,COUNT(*) AS count FROM issues i JOIN timeline_entries t ON t.id=i.entryId
    WHERE t.deletedAt IS NULL GROUP BY i.projectId
  `).all().map(issue => [issue.projectId, issue.count]))
  return listProjects(db, {}, now).filter(project => {
    const { plannedStart, plannedEnd, actualStart, actualEnd, status, createdAt } = project
    const actualThrough = actualEnd ?? (actualStart != null && ['running', 'abnormal'].includes(status)
      ? Math.max(actualStart, now)
      : null)
    if (overlap(plannedStart, plannedEnd) || overlap(actualStart, actualThrough)) return true
    return [plannedStart, plannedEnd, actualStart, actualEnd].every(value => value == null) &&
      createdAt >= first && createdAt < next
  }).map(project => ({ ...project, issueCount: counts.get(project.id) ?? 0 }))
}
