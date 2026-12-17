import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'
import sharp from 'sharp'

const require = createRequire(import.meta.url)
const unzipper = createRequire(require.resolve('exceljs'))('unzipper')
// FFmpeg/libx265 生成的 16×16 单色 HEVC 帧，封装成 HEIC；运行测试无需安装 FFmpeg。
const heic = Buffer.from(
  'AAAAGGZ0eXBoZWljAAAAAG1pZjFoZWljAAABJm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABRgAAAGMAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAKppcHJwAAAAjWlwY28AAAAUaXNwZQAAAAAAAAAQAAAAEAAAAHFodmNDAQQIAAAAn6gAAAAAHvAA/P34+AAADwOgAAEAF0ABDAH//wQIAAADAJ+oAAADAAAeugJAoQABACZCAQEECAAAAwCfqAAAAwAAHqCIRZbqryvAWgIAAAMAAgAAAwAyEKIAAQAGRAHBc8CJAAAAFWlwbWEAAAAAAAAAAQABAoGCAAAAa21kYXQAAAAXQAEMAf//BAgAAAMAn6gAAAMAAB66AkAAAAAmQgEBBAgAAAMAn6gAAAMAAB6giEWW6q8rwFoCAAADAAIAAAMAMhAAAAAGRAHBc8CJAAAAECgBr3j3BAP/C7xE73/o3eA=',
  'base64',
)

export async function checkV2Projects({ request }) {
  const json = async (path, options) => (await request(path, options)).json()
  const bytes = async (path, options) => Buffer.from(await (await request(path, options)).arrayBuffer())
  const post = (path, body, status = 201) => json(path, { method: 'POST', body, status })
  const patch = (path, body) => json(path, { method: 'PATCH', body })
  const remove = path => json(path, { method: 'DELETE' })
  const base = '/api/projects'
  const now = Date.now()
  const hour = 3_600_000
  const project = await post(base, {
    name: 'v2 冒烟试验', type: '干热工作', condition: '示例条件', criterion: '示例判定',
    plannedStart: now - hour, plannedEnd: now + 2 * hour, inspectionIntervalHours: 1,
    samples: [{ model: '冒烟型号', sn: 'V2-SMOKE-SN' }],
  })
  const path = `${base}/${project.id}`
  await patch(path, { plannedStart: now - 2 * hour })
  const notices = await json('/api/notifications?category=test')
  assert.equal(notices.items.filter(item => item.link === `#/projects/${project.id}` &&
    item.title === '试验该开始了').length, 1)
  const started = await post(`${path}/start`, { timestamp: now - hour }, 200)
  assert.equal(started.nextInspectionAt, now)
  const inspection = await post(`${path}/timeline`, { type: 'inspection', timestamp: now, content: '巡检温度正常' })
  assert.equal(inspection.nextInspectionAt, now + hour)
  const anomaly = await post(`${path}/timeline`, {
    type: 'abnormal', pendingPhotos: true, markAbnormal: true, severity: 'serious',
  })
  const entry = `${path}/timeline/${anomaly.addedEntryId}`
  const edited = await patch(entry, { content: '检查发现异常' })
  assert.ok(edited.timeline.find(item => item.id === anomaly.addedEntryId).editedAt)

  const form = (key, data = heic) => {
    const body = new FormData()
    body.set('uploadKey', key)
    body.set('photos', new Blob([data], { type: 'image/heic' }), '测试照片.heic')
    return body
  }
  const rejected = await post(`${entry}/photos`, form('bad', Buffer.from('invalid heic')), 415)
  assert.match(rejected.error, /HEIC/)
  const saved = await post(`${entry}/photos`, form('first'))
  const [first] = saved.photos
  const retried = await post(`${entry}/photos`, form('first'), 200)
  assert.deepEqual(retried.photos.map(photo => photo.id), [first.id])
  assert.deepEqual(await bytes(`${first.originalUrl}?download=1`), heic)
  const preview = await sharp(await bytes(first.previewUrl)).metadata()
  assert.equal(preview.format, 'jpeg')
  assert.equal(preview.width, 16)
  assert.equal((await sharp(await bytes(first.thumbnailUrl)).metadata()).format, 'webp')

  const backup = await unzipper.Open.buffer(await bytes('/api/settings/backup'))
  const sourceFile = backup.files.find(file => file.path === first.archivePath)
  assert.ok(sourceFile, '备份包含 HEIC 原图')
  assert.deepEqual(await sourceFile.buffer(), heic)
  assert.ok(backup.files.some(file => file.path === first.archivePath.replace(/\.heic$/, '.preview.jpg')))

  const withSecond = await post(`${entry}/photos`, form('second'))
  assert.equal(withSecond.photos.length, 2)
  const { photos } = await remove(`${path}/photos/${first.id}`)
  assert.equal(photos.length, 1)
  await request(first.originalUrl, { status: 404 })
  const draft = await json(`${path}/conclusion-draft`)
  assert.match(draft.conclusion, /严重/)
  assert.match(draft.conclusion, /检查发现异常/)
  const deleted = await remove(entry)
  assert.equal(deleted.deletedTimelineCount, 1)
  assert.equal(deleted.issues.length, 0)
  assert.equal(deleted.photos.length, 0)
  await request(photos[0].originalUrl, { status: 404 })
  const structured = await json(`${path}/export/json`)
  assert.ok(!structured.timeline.some(item => item.id === anomaly.addedEntryId))
  assert.equal(structured.schemaVersion, 1)
  console.log('✓ v2 开始提醒、巡检、时间轴留痕、HEIC 原图和预览、单张重试、删除及备份')

  const copied = await post(`${path}/copy`, { name: 'v2 配置副本' })
  assert.equal(copied.status, 'pending')
  assert.deepEqual([copied.plannedStart, copied.plannedEnd, copied.actualStart, copied.actualEnd], [null, null, null, null])
  assert.deepEqual([copied.condition, copied.criterion, copied.samples[0].sn], [
    project.condition, project.criterion, project.samples[0].sn,
  ])
  const template = await post(`${path}/template`, { name: 'v2 配置模板' })
  assert.ok((await json(`${base}/templates`)).some(item => item.id === template.id))
  const templated = await post(base, { ...template, name: '从模板创建' })
  assert.equal(templated.samples[0].sn, project.samples[0].sn)
  const [sample] = await json(`${base}/sample-library?q=V2-SMOKE-SN`)
  assert.equal(sample.projectCount, 3)
  assert.deepEqual(new Set((await json(`${base}/sample-library/${sample.id}`)).projects.map(item => item.id)),
    new Set([project.id, copied.id, templated.id]))
  await request(`${base}/templates/${template.id}`, { method: 'DELETE', status: 204 })
  const done = await post(`${path}/end`, { conclusion: '手动确认试验小结' }, 200)
  assert.equal(done.conclusion, '手动确认试验小结')
  const month = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Shanghai' }).format(now)
  const ledger = new ExcelJS.Workbook()
  await ledger.xlsx.load(await bytes(`${base}/ledger?month=${month}`))
  assert.ok(ledger.worksheets[0].findRow(2))
  const cells = []
  ledger.worksheets[0].eachRow(row => row.eachCell(cell => cells.push(cell.text)))
  assert.ok(cells.includes('手动确认试验小结'))
  assert.ok(cells.some(cell => cell.includes('V2-SMOKE-SN')))
  console.log('✓ v2 项目复制、模板、样品库历史、结束小结与月台账 XLSX')
}
