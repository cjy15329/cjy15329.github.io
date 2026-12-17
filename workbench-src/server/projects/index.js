import { Router } from 'express'
import { recordAudit } from '../audit.js'
import { copyProject, deleteTemplate, listTemplates, monthlyProjects, sampleHistory, sampleLibrary, saveTemplate } from './catalog.js'
import { sendProjectExport, sendProjectLedger } from './exports.js'
import { reapDeletedPhotoFiles, sendPhoto, withProjectPhotoLease, withTimelineUpload } from './photos.js'
import {
  addEntry,
  addEntryPhoto,
  changeProjectState,
  conclusionDraft,
  deleteTask,
  getTask,
  listTasks,
  saveTask,
  taskDetail,
  deleteEntry,
  deletePhoto,
  getProject,
  httpError,
  listProjects,
  parseEntry,
  photoUploadNeeded,
  projectDetail,
  saveProject,
  textField,
  timestampField,
  updateEntry,
  updateIssue,
  uploadKeyField,
} from './store.js'

export { setupProjects } from './store.js'
export { scanProjectReminders, seedProjects } from './reminders.js'
export { reapDeletedPhotoFiles, withProjectPhotoLease } from './photos.js'

function jsonBody(value) {
  if (value == null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw httpError(400, '请求内容须为 JSON 对象')
  return value
}

export function projectsRouter({ db, dataDir, getSettings, onChange, onEvent }) {
  // 挂载路由前还没有归档读取者，可以安全清理上次删除的文件。
  reapDeletedPhotoFiles(db, dataDir)
  const router = Router()
  const refreshReminders = () => {
    try {
      const result = onChange?.()
      result?.catch?.(error => console.error('扫描试验提醒失败', error))
    } catch (error) {
      console.error('扫描试验提醒失败', error)
    }
  }

  const detail = id => projectDetail(db, id, getSettings?.())

  router.get('/', (_request, response) => response.json(listProjects(db, getSettings?.())))
  router.get('/tasks', (_request, response) => response.json(listTasks(db)))
  router.post('/tasks', (request, response) => {
    const id = saveTask(db, jsonBody(request.body))
    recordAudit(db, '工作台', '创建测试任务', getTask(db, id)?.name || '', '')
    response.status(201).json(taskDetail(db, id))
  })
  router.get('/tasks/:taskId', (request, response) => response.json(taskDetail(db, request.params.taskId)))
  router.patch('/tasks/:taskId', (request, response) => {
    const current = getTask(db, request.params.taskId)
    saveTask(db, jsonBody(request.body), current)
    response.json(taskDetail(db, current.id))
  })
  router.delete('/tasks/:taskId', (request, response) => {
    const task = deleteTask(db, request.params.taskId)
    recordAudit(db, '工作台', '删除测试任务', task.name, '子测试已解除归属')
    response.status(204).end()
  })
  router.get('/templates', (_request, response) => response.json(listTemplates(db)))
  router.delete('/templates/:templateId', (request, response) => {
    deleteTemplate(db, request.params.templateId)
    response.status(204).end()
  })
  router.get('/sample-library', (request, response) => response.json(sampleLibrary(db, request.query.q)))
  router.get('/sample-library/:sampleId', (request, response) => {
    response.json(sampleHistory(db, request.params.sampleId, getSettings?.()))
  })
  router.get('/ledger', (request, response) => {
    const month = request.query.month
    return sendProjectLedger(monthlyProjects(db, month), month, response)
  })
  router.get('/types', (request, response) => {
    response.json(db.prepare('SELECT name FROM project_types ORDER BY rowid').pluck().all())
  })
  router.post('/types', (request, response) => {
    const name = textField(jsonBody(request.body).name, '试验类型', 60, true)
    db.prepare('INSERT OR IGNORE INTO project_types(name) VALUES (?)').run(name)
    response.status(201).json(name)
  })
  router.get('/chambers', (_request, response) => {
    response.json(db.prepare(`
      SELECT c.*, (SELECT count(*) FROM test_projects p WHERE p.chamberId=c.id AND p.deletedAt IS NULL) AS projectCount
      FROM chambers c ORDER BY c.id
    `).all())
  })
  router.post('/chambers', (request, response) => {
    const body = jsonBody(request.body)
    const name = textField(body.name, '温箱名称', 60, true)
    const location = textField(body.location ?? '', '位置', 120)
    const notes = textField(body.notes ?? '', '备注', 500)
    const info = db.prepare('INSERT INTO chambers(name, location, notes, createdAt) VALUES (?,?,?,?)')
      .run(name, location, notes, Date.now())
    recordAudit(db, '工作台', '新增温箱', name, location)
    response.status(201).json(db.prepare('SELECT * FROM chambers WHERE id=?').get(info.lastInsertRowid))
  })
  router.delete('/chambers/:chamberId', (request, response) => {
    const chamber = db.prepare('SELECT * FROM chambers WHERE id=?').get(request.params.chamberId)
    if (!chamber) throw httpError(404, '温箱不存在')
    db.transaction(() => {
      db.prepare('UPDATE test_projects SET chamberId=NULL WHERE chamberId=?').run(chamber.id)
      db.prepare('DELETE FROM chambers WHERE id=?').run(chamber.id)
    })()
    recordAudit(db, '工作台', '删除温箱', chamber.name, '')
    response.status(204).end()
  })
  router.post('/', (request, response) => {
    const id = saveProject(db, jsonBody(request.body))
    recordAudit(db, '工作台', '创建试验', getProject(db, id)?.name || '', '')
    refreshReminders()
    response.status(201).json(detail(id))
  })
  router.get('/trash', (_request, response) => {
    const rows = db.prepare('SELECT id, name, type, status, deletedAt FROM test_projects WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC').all()
    response.json(rows)
  })
  router.post('/:id/restore', (request, response) => {
    if (!db.prepare('UPDATE test_projects SET deletedAt=NULL WHERE id=? AND deletedAt IS NOT NULL').run(request.params.id).changes) {
      throw httpError(404, '回收站中没有这个试验')
    }
    recordAudit(db, '工作台', '恢复试验', getProject(db, request.params.id)?.name || '', '')
    response.json(detail(request.params.id))
  })
  router.delete('/trash/:id', (request, response) => {
    const project = getProject(db, request.params.id)
    if (!project || project.deletedAt == null) throw httpError(404, '回收站中没有这个试验')
    db.transaction(() => {
      db.prepare('DELETE FROM photos WHERE projectId=?').run(request.params.id)
      db.prepare('DELETE FROM issues WHERE projectId=?').run(request.params.id)
      db.prepare('DELETE FROM timeline_entries WHERE projectId=?').run(request.params.id)
      db.prepare('DELETE FROM test_samples WHERE projectId=?').run(request.params.id)
      db.prepare('DELETE FROM test_projects WHERE id=?').run(request.params.id)
    })()
    recordAudit(db, '工作台', '彻底删除试验', project.name, '')
    response.status(204).end()
  })
  router.post('/import', (request, response) => {
    const rows = jsonBody(request.body).rows
    if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw httpError(400, '导入数据须为 1–200 行')
    const byName = new Map(db.prepare('SELECT id, name FROM chambers').all().map(chamber => [chamber.name, chamber.id]))
    const parseTime = (value) => {
      if (value == null || value === '') return null
      const text = String(value).trim()
      const naive = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/.exec(text)
      const withTz = naive ? Date.parse(`${naive[1]}T${naive[2] ? (naive[2].length === 5 ? naive[2] + ':00' : naive[2]) : '00:00:00'}+08:00`) : Date.parse(text)
      return Number.isFinite(withTz) ? withTz : null
    }
    let created = 0
    const errors = []
    rows.forEach((row, index) => {
      try {
        if (!row || typeof row !== 'object') throw new Error('行格式无效')
        const model = String(row.model ?? '').trim()
        const sn = String(row.sn ?? '').trim()
        if ((model && !sn) || (!model && sn)) throw new Error('样品型号和 SN 要成对填写')
        saveProject(db, {
          name: row.name, type: String(row.type ?? '').trim() || '干热工作',
          condition: String(row.condition ?? ''), criterion: '', notes: String(row.notes ?? ''),
          plannedStart: parseTime(row.plannedStart), plannedEnd: parseTime(row.plannedEnd),
          status: 'pending', inspectionIntervalHours: null,
          chamberId: row.chamberName ? (byName.get(String(row.chamberName).trim()) ?? null) : null,
          samples: model ? [{ model, sn }] : [],
        })
        created += 1
      } catch (error) {
        errors.push({ row: index + 1, message: error.message })
      }
    })
    recordAudit(db, '工作台', '批量导入试验', `${created} 个`, errors.length ? `失败 ${errors.length} 行` : '')
    refreshReminders()
    response.status(201).json({ created, errors })
  })
  router.get('/issues', (request, response) => {
    const { category, q } = request.query
    let sql = 'SELECT i.*, p.name AS projectName FROM issues i JOIN test_projects p ON p.id=i.projectId WHERE p.deletedAt IS NULL'
    const params = []
    if (category) { sql += ' AND i.category=?'; params.push(String(category)) }
    if (q) { sql += ' AND (i.phenomenon LIKE ? OR i.handling LIKE ? OR p.name LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`) }
    sql += ' ORDER BY i.createdAt DESC LIMIT 200'
    response.json(db.prepare(sql).all(...params))
  })
  router.get('/:id', (request, response) => response.json(detail(request.params.id)))
  router.post('/:id/copy', (request, response) => {
    const id = copyProject(db, request.params.id, jsonBody(request.body))
    response.status(201).json(detail(id))
  })
  router.post('/:id/template', (request, response) => {
    response.status(201).json(saveTemplate(db, request.params.id, jsonBody(request.body)))
  })
  router.get('/:id/conclusion-draft', (request, response) => {
    const timestamp = timestampField(request.query.timestamp, '记录时间') ?? Date.now()
    response.json({ conclusion: conclusionDraft(db, request.params.id, timestamp) })
  })
  router.patch('/:id', (request, response) => {
    const current = getProject(db, request.params.id)
    saveProject(db, jsonBody(request.body), current)
    refreshReminders()
    response.json(detail(current.id))
  })
  router.delete('/:id', (request, response) => {
    const project = getProject(db, request.params.id)
    if (!project || project.deletedAt != null) throw httpError(404, '试验项目不存在')
    db.prepare('UPDATE test_projects SET deletedAt=? WHERE id=?').run(Date.now(), request.params.id)
    recordAudit(db, '工作台', '删除试验（进回收站）', project.name, '')
    // 照片文件清理由设置页的存储清理或下次服务启动时运行。
    response.status(204).end()
  })
  for (const action of ['start', 'end']) {
    router.post(`/:id/${action}`, (request, response) => {
      changeProjectState(db, request.params.id, action, jsonBody(request.body))
      refreshReminders()
      if (action === 'end') {
        try { onEvent?.({ kind: 'completed', project: getProject(db, request.params.id) }) } catch {}
      }
      response.json(detail(request.params.id))
    })
  }
  router.post('/:id/timeline', async (request, response) => {
    const project = getProject(db, request.params.id)
    let addedEntry = null
    const addedEntryId = await withTimelineUpload(request, response, dataDir, async (body, files, preparePhotos) => {
      const entry = parseEntry(jsonBody(body), files.length)
      const photos = await preparePhotos()
      addedEntry = entry
      return addEntry(db, project.id, entry, photos)
    })
    refreshReminders()
    if (addedEntry && (addedEntry.type === 'abnormal' || addedEntry.markAbnormal)) {
      try { onEvent?.({ kind: 'abnormal', project, entry: addedEntry }) } catch {}
    }
    response.status(201).json({ ...detail(project.id), addedEntryId })
  })
  router.post('/:id/timeline/:entryId/photos', async (request, response) => {
    const { id, entryId } = request.params
    const added = await withTimelineUpload(request, response, dataDir, async (body, files, preparePhotos) => {
      if (files.length !== 1) throw httpError(400, '请选择一张照片上传')
      const uploadKey = uploadKeyField(body.uploadKey)
      if (!photoUploadNeeded(db, id, entryId, uploadKey)) return false
      const [photo] = await preparePhotos()
      return addEntryPhoto(db, id, entryId, photo, uploadKey)
    })
    response.status(added ? 201 : 200).json(detail(id))
  })
  router.patch('/:id/timeline/:entryId', (request, response) => {
    updateEntry(db, request.params.id, request.params.entryId, jsonBody(request.body))
    refreshReminders()
    response.json(detail(request.params.id))
  })
  router.delete('/:id/timeline/:entryId', (request, response) => {
    deleteEntry(db, request.params.id, request.params.entryId)
    refreshReminders()
    response.json(detail(request.params.id))
  })
  router.patch('/:id/issues/:issueId', (request, response) => {
    updateIssue(db, request.params.id, request.params.issueId, jsonBody(request.body))
    response.json(detail(request.params.id))
  })
  router.delete('/:id/photos/:photoId', (request, response) => {
    deletePhoto(db, request.params.id, request.params.photoId)
    response.json(detail(request.params.id))
  })
  router.get('/:id/photos/:photoId/:variant', (request, response) => sendPhoto(db, dataDir, request, response))
  router.get('/:id/series', (request, response) => {
    getProject(db, request.params.id)
    const rows = db.prepare('SELECT id, name, columnsJson, pointsJson, createdAt FROM project_series WHERE projectId=? ORDER BY id').all(request.params.id)
    response.json(rows.map(row => ({ id: row.id, name: row.name, columns: JSON.parse(row.columnsJson), points: JSON.parse(row.pointsJson), createdAt: row.createdAt })))
  })
  router.post('/:id/series', (request, response) => {
    getProject(db, request.params.id)
    const { name, columns, points } = jsonBody(request.body)
    if (typeof name !== 'string' || !name.trim() || name.length > 120) throw httpError(400, '曲线名称无效')
    if (!Array.isArray(columns) || columns.length < 2 || columns.length > 9 || columns.some(column => typeof column !== 'string' || !column)) throw httpError(400, '曲线列无效')
    if (!Array.isArray(points) || !points.length || points.length > 2000) throw httpError(400, '曲线数据点须为 1–2000 个')
    for (const point of points) {
      if (!Array.isArray(point) || point.length !== columns.length || !Number.isFinite(point[0])
        || point.slice(1).some(value => value !== null && !Number.isFinite(value))) throw httpError(400, '曲线数据格式无效')
    }
    const info = db.prepare('INSERT INTO project_series(projectId, name, columnsJson, pointsJson, createdAt) VALUES (?,?,?,?,?)')
      .run(request.params.id, name.trim(), JSON.stringify(columns), JSON.stringify(points), Date.now())
    recordAudit(db, '工作台', '导入数据曲线', name.trim(), `试验 ${request.params.id}`)
    response.status(201).json({ id: info.lastInsertRowid, name: name.trim(), columns, points, createdAt: Date.now() })
  })
  router.delete('/:id/series/:seriesId', (request, response) => {
    const result = db.prepare('DELETE FROM project_series WHERE id=? AND projectId=?').run(request.params.seriesId, request.params.id)
    if (!result.changes) throw httpError(404, '曲线不存在')
    response.status(204).end()
  })
  router.get('/:id/export/:kind', async (request, response) => {
    if (!['json', 'xlsx', 'zip', 'reportgen'].includes(request.params.kind)) throw httpError(404, '导出格式不存在')
    const { id, kind } = request.params
    const send = () => sendProjectExport(detail(id), dataDir, kind, response)
    await (kind === 'zip' ? withProjectPhotoLease(dataDir, send) : send())
  })
  return router
}
