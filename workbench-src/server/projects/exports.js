import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ZipArchive } from 'archiver'
import ExcelJS from 'exceljs'

const statusLabels = { pending: '未开始', running: '进行中', completed: '已完成', abnormal: '有异常', cancelled: '已取消' }
const entryLabels = { start: '开始', inspection: '巡检', abnormal: '异常', handling: '处理', note: '备注', end: '结束' }
const severityLabels = { concern: '关注', abnormal: '异常', serious: '严重' }
const issueLabels = { open: '未处理', working: '处理中', closed: '已关闭' }
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
})

function dateLabel(value) {
  return value == null ? '' : dateFormat.format(value)
}

function photoNames(photos) {
  const names = photos.map(photo => `${photo.fileName}（${photo.archivePath}）`).join('\n')
  return names.length <= 32000 ? names : `${names.slice(0, 31960)}\n完整文件名见照片清单`
}

function makeSheet(workbook, name, columns, rows) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = columns.map(([header, width]) => ({ header, width }))
  sheet.properties.defaultRowHeight = 24
  sheet.addRows(rows)
  const header = sheet.getRow(1)
  header.height = 28
  header.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17364B' } }
    cell.alignment = { vertical: 'middle' }
  })
  sheet.eachRow((row, number) => {
    if (number === 1) return
    row.eachCell(cell => {
      cell.alignment = { vertical: 'top', wrapText: true }
      if (number % 2 === 0) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF5FA' } }
      }
    })
  })
  return sheet
}

async function workbookFor(project) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '个人工作台'
  makeSheet(workbook, '项目信息', [['项目字段', 24], ['内容', 70]], [
    ['项目名称', project.name], ['试验类型', project.type], ['当前状态', statusLabels[project.status]],
    ['试验条件', project.condition], ['判定依据', project.criterion], ['备注', project.notes], ['结论小结', project.conclusion],
    ['计划开始', dateLabel(project.plannedStart)], ['计划结束', dateLabel(project.plannedEnd)],
    ['实际开始', dateLabel(project.actualStart)], ['实际结束', dateLabel(project.actualEnd)],
    ['巡检间隔（小时）', project.inspectionIntervalHours ?? '继承设置'], ['显示时区', 'Asia/Shanghai'],
  ])
  makeSheet(workbook, '样品', [['型号', 38], ['SN', 38]], project.samples.map(sample => [sample.model, sample.sn]))
  makeSheet(workbook, '时间轴', [['时间', 25], ['类型', 15], ['内容', 65], ['关联问题', 14], ['图片文件', 68]],
    project.timeline.slice().reverse().map(entry => [
      dateLabel(entry.timestamp), entryLabels[entry.type], entry.content, entry.issueId ?? '', photoNames(entry.photos),
    ]))
  makeSheet(workbook, '问题清单', [
    ['问题 ID', 14], ['现象', 52], ['处理过程', 65], ['严重程度', 15],
    ['处理状态', 16], ['影响结论', 14], ['图片文件', 68],
  ], project.issues.map(issue => [
    issue.id, issue.phenomenon, issue.handling, severityLabels[issue.severity], issueLabels[issue.status],
    issue.affectsConclusion ? '是' : '否', photoNames(issue.photos),
  ]))
  makeSheet(workbook, '照片清单', [['文件名', 42], ['归档路径', 62], ['时间轴 ID', 16], ['上传时间', 25]],
    project.photos.map(photo => [photo.fileName, photo.archivePath, photo.entryId, dateLabel(photo.createdAt)]))
  return workbook.xlsx.writeBuffer()
}

// 报告生成器（reportgen）数据格式：基本信息（字段/内容）+ 测试项目（一行一试验），可直接导入生成器。
async function reportgenWorkbook(project) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '个人工作台';
  const info = workbook.addWorksheet('基本信息');
  info.addRows([
    ['字段', '内容'],
    ['项目名称', project.name], ['试验类型', project.type],
    ['样品型号', project.samples.map(sample => sample.model).join('、')],
    ['样品SN', project.samples.map(sample => sample.sn).join('、')],
    ['试验条件', project.condition], ['判定依据', project.criterion],
    ['计划开始', dateLabel(project.plannedStart)], ['计划结束', dateLabel(project.plannedEnd)],
    ['实际开始', dateLabel(project.actualStart)], ['实际结束', dateLabel(project.actualEnd)],
    ['试验结论', project.conclusion], ['备注', project.notes],
    ['导出时间', dateLabel(Date.now())],
  ]);
  const tests = workbook.addWorksheet('测试项目');
  const issuesText = project.issues.map(issue => `${issue.phenomenon}${issue.handling ? '（处理：' + issue.handling + '）' : ''}`).join('；');
  const durationH = project.actualStart != null && project.actualEnd != null
    ? ((project.actualEnd - project.actualStart) / 3_600_000).toFixed(1) : '';
  tests.addRows([
    ['试验项目', '试验类型', '试验条件', '判定依据', '样品型号', '样品SN', '计划开始', '计划结束', '实际开始', '实际结束', '试验时长h', '试验结论', '异常记录', '备注'],
    [project.name, project.type, project.condition, project.criterion,
      project.samples.map(sample => sample.model).join('、'), project.samples.map(sample => sample.sn).join('、'),
      dateLabel(project.plannedStart), dateLabel(project.plannedEnd), dateLabel(project.actualStart), dateLabel(project.actualEnd),
      durationH, project.conclusion, issuesText, project.notes],
  ]);
  return workbook.xlsx.writeBuffer();
}

export async function sendProjectExport(project, dataDir, kind, response) {
  const base = `test-project-${project.id}`
  const { deletedTimelineCount, ...visibleProject } = project
  const snapshot = { schemaVersion: 1, ...visibleProject }
  if (kind === 'json') return response.attachment(`${base}.json`).json(snapshot)
  if (kind === 'reportgen') return response.attachment(`report-data-${project.id}.xlsx`).send(await reportgenWorkbook(project));
  const workbook = await workbookFor(project)
  if (kind === 'xlsx') return response.attachment(`${base}.xlsx`).send(workbook)

  const archive = new ZipArchive({ zlib: { level: 4 } })
  archive.on('warning', error => archive.destroy(error))
  response.on('close', () => {
    if (!response.writableFinished) archive.abort()
  })
  response.attachment(`${base}.zip`)
  archive.append(workbook, { name: `${base}.xlsx` })
  archive.append(JSON.stringify(snapshot, null, 2), { name: `${base}.json` })
  for (const photo of project.photos) {
    archive.file(resolve(dataDir, photo.archivePath), { name: photo.archivePath })
  }
  await Promise.all([pipeline(archive, response), archive.finalize()])
}

export async function sendProjectLedger(projects, month, response) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '个人工作台'
  const sheet = makeSheet(workbook, '试验台账', [
    ['项目名称', 38], ['试验类型', 18], ['样品型号 / SN', 54],
    ['计划开始', 24], ['计划结束', 24], ['实际开始', 24], ['实际结束', 24],
    ['状态', 14], ['问题数', 10], ['结论小结', 62],
  ], projects.map(project => [
    project.name, project.type,
    project.samples.map(sample => `${sample.model} / ${sample.sn}`).join('\n'),
    dateLabel(project.plannedStart), dateLabel(project.plannedEnd),
    dateLabel(project.actualStart), dateLabel(project.actualEnd),
    statusLabels[project.status], project.issueCount, project.conclusion,
  ]))
  sheet.autoFilter = 'A1:J1'
  response.attachment(`试验台账-${month}.xlsx`).send(await workbook.xlsx.writeBuffer())
}
