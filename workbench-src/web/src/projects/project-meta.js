import {onMounted, onUnmounted, ref} from 'vue'

export const statusLabels = {
  pending: '未开始',
  running: '进行中',
  completed: '已完成',
  abnormal: '有异常',
  cancelled: '已取消',
}

export const timelineLabels = {
  start: '开始',
  inspection: '巡检',
  abnormal: '异常',
  handling: '处理',
  note: '备注',
  end: '结束',
}

export const severityLabels = {concern: '关注', abnormal: '异常', serious: '严重'}
export const issueStatusLabels = {open: '未处理', working: '处理中', closed: '已关闭'}
export const defaultPhrases = ['温度正常，运行稳定', '外观检查无异常', '按计划巡检，无异常']

const testColors = new Map([
  ['低温贮存', '--test-cold-storage'], ['低温工作', '--test-cold-operation'],
  ['干热贮存', '--test-dry-storage'], ['干热工作', '--test-dry-operation'],
  ['恒定湿热', '--test-steady-humidity'], ['交变湿热', '--test-cyclic-humidity'],
  ['温度变化', '--test-temperature-cycle'],
])

export function projectTypeStyle(type) {
  const color = testColors.get(type)
  return {'--project-color': color ? `var(${color}, var(--accent))` : 'var(--accent)'}
}

export function inspectionDue(project, now) {
  return isActive(project) && project.nextInspectionAt != null && now >= project.nextInspectionAt
}

export const inspectionHref = (project) => `#/projects/${project.id}/inspection`

export function shanghaiMonth(time = Date.now()) {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 7)
}

export function isActive(project) {
  return project.actualEnd == null && (project.status === 'running' || project.status === 'abnormal')
}

export function isOverdue(project, now) {
  return isActive(project) && project.plannedEnd != null && now >= project.plannedEnd
}

export function remainingTime(end, now) {
  if (end == null) return '—'
  // 只显示到分钟：还剩 X 小时 Y 分钟；不足 1 小时只显示分钟。逾期同理（调用方另有超时文案）。
  const minutes = Math.ceil(Math.abs(end - now) / 60000)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours ? `${hours} 小时 ${rest} 分钟` : `${rest} 分钟`
}

export function progressPercent(project, now) {
  const start = project.actualStart ?? project.plannedStart
  if (project.status === 'completed') return 100
  if (start == null || project.plannedEnd == null || !isActive(project)) return 0
  const duration = project.plannedEnd - start
  if (duration <= 0) return now >= project.plannedEnd ? 100 : 0
  return Math.max(0, Math.min(100, Math.floor((now - start) / duration * 100)))
}

export function useProjectClock() {
  const now = ref(Date.now())
  let timer
  onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 30000) })
  onUnmounted(() => clearInterval(timer))
  return now
}
