<script setup>
import { computed, onMounted, ref } from 'vue'
import { Trash2, Upload } from 'lucide-vue-next'
import { api } from '../lib.js'
import { confirmAction } from '../confirm.js'

const props = defineProps({ projectId: { type: [Number, String], required: true } })
const list = ref([])
const selectedId = ref(null)
const name = ref('')
const error = ref('')
const busy = ref(false)
const colors = ['#1f6aa5', '#c96f2e', '#3f8f5f', '#8a5fb0', '#b03a3a', '#2e7f86', '#a8862e', '#4a6fb5']

const selected = computed(() => list.value.find(item => item.id === selectedId.value) ?? list.value[0] ?? null)
const chart = computed(() => {
  const data = selected.value
  if (!data) return null
  const { columns, points } = data
  let yMin = Infinity
  let yMax = -Infinity
  for (const point of points) {
    for (let i = 1; i < columns.length; i++) {
      const value = point[i]
      if (value != null) { yMin = Math.min(yMin, value); yMax = Math.max(yMax, value) }
    }
  }
  if (!Number.isFinite(yMin)) return null
  if (yMax - yMin < 1e-9) { yMax += 0.5; yMin -= 0.5 }
  const pad = (yMax - yMin) * 0.06
  yMin -= pad; yMax += pad
  const xMin = points[0][0]
  const xMax = points[points.length - 1][0]
  const W = 720, H = 250, L = 52, R = 12, T = 12, B = 26
  const sx = (x) => L + (xMax === xMin ? 0.5 : (x - xMin) / (xMax - xMin)) * (W - L - R)
  const sy = (y) => T + (1 - (y - yMin) / (yMax - yMin)) * (H - T - B)
  const lines = []
  for (let i = 1; i < columns.length; i++) {
    let d = ''
    let pen = false
    for (const point of points) {
      const value = point[i]
      if (value == null) { pen = false; continue }
      d += `${pen ? 'L' : 'M'}${sx(point[0]).toFixed(1)},${sy(value).toFixed(1)} `
      pen = true
    }
    lines.push({ d, color: colors[(i - 1) % colors.length], name: columns[i] })
  }
  const isTime = xMin > 1e11
  const fmtX = (x) => isTime
    ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(x)
    : String(Math.round(x * 100) / 100)
  const fmtY = (y) => String(Math.round(y * 100) / 100)
  return {
    lines, W, H,
    yLabels: [yMin + pad, (yMin + yMax) / 2, yMax - pad].map(value => ({ y: sy(value), text: fmtY(value) })),
    xLabels: [xMin, (xMin + xMax) / 2, xMax].map(value => ({ x: sx(value), text: fmtX(value) })),
    gridY: [0.25, 0.5, 0.75].map(f => T + f * (H - T - B)),
  }
})
const columnStats = computed(() => {
  const data = selected.value
  if (!data) return []
  return data.columns.slice(1).map((column, index) => {
    const values = data.points.map(point => point[index + 1]).filter(value => value != null)
    if (!values.length) return { column, text: '无数据', color: colors[index % colors.length] }
    const min = Math.min(...values)
    const max = Math.max(...values)
    const avg = values.reduce((a, b) => a + b, 0) / values.length
    const round = (v) => Math.round(v * 100) / 100
    return { column, color: colors[index % colors.length], text: `最小 ${round(min)} · 最大 ${round(max)} · 平均 ${round(avg)}` }
  })
})

async function load() {
  list.value = await api(`/api/projects/${props.projectId}/series`)
  if (list.value.length && selectedId.value == null) selectedId.value = list.value[0].id
}

function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).filter(line => line.trim())
  if (lines.length < 2) throw new Error('CSV 至少需要表头和一行数据')
  const split = (line) => line.split(/[,;\t]/).map(cell => cell.trim())
  const columns = split(lines[0])
  if (columns.length < 2) throw new Error('CSV 至少需要时间列和一列数据')
  const rows = []
  for (const line of lines.slice(1)) {
    const cells = split(line)
    let x = Number(cells[0])
    if (!Number.isFinite(x)) {
      const parsed = Date.parse(cells[0].replace(' ', 'T'))
      if (Number.isFinite(parsed)) x = parsed
    }
    if (!Number.isFinite(x)) continue
    const values = columns.slice(1).map((_, i) => {
      const value = Number(cells[i + 1])
      return Number.isFinite(value) ? value : null
    })
    if (values.every(value => value === null)) continue
    rows.push([x, ...values])
  }
  if (!rows.length) throw new Error('CSV 里没有可用的数据行')
  rows.sort((a, b) => a[0] - b[0])
  const MAX = 1200
  if (rows.length <= MAX) return { columns, points: rows }
  const points = []
  const bucket = rows.length / MAX
  for (let i = 0; i < MAX; i++) {
    const slice = rows.slice(Math.floor(i * bucket), Math.floor((i + 1) * bucket))
    if (!slice.length) continue
    const averaged = [slice[0][0]]
    for (let c = 1; c < columns.length; c++) {
      const values = slice.map(row => row[c]).filter(value => value !== null)
      averaged.push(values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)
    }
    points.push(averaged)
  }
  return { columns, points }
}

async function onFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  error.value = ''
  busy.value = true
  try {
    const { columns, points } = parseCsv(await file.text())
    const created = await api(`/api/projects/${props.projectId}/series`, {
      method: 'POST',
      body: { name: name.value.trim() || file.name.replace(/\.csv$/i, ''), columns, points },
    })
    list.value.push(created)
    selectedId.value = created.id
    name.value = ''
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}

async function remove(item) {
  if (!await confirmAction({ title: '删除曲线', message: `删除「${item.name}」？`, confirmLabel: '删除', danger: true })) return
  await api(`/api/projects/${props.projectId}/series/${item.id}`, { method: 'DELETE' })
  list.value = list.value.filter(entry => entry.id !== item.id)
  if (selectedId.value === item.id) selectedId.value = list.value[0]?.id ?? null
}

onMounted(() => load().catch(failure => { error.value = failure.message }))
</script>

<template>
  <section class="stack" aria-labelledby="curve-heading">
    <h2 id="curve-heading">数据曲线</h2>
    <div class="glass panel stack">
      <p class="muted">导入温箱、功率分析仪导出的 CSV：第一列是时间（或序号），后面每列是一路数据。超过 1200 点会自动抽稀。</p>
      <div class="button-row">
        <label class="field" style="min-width:180px">曲线名称<input v-model="name" type="text" maxlength="120" placeholder="默认用文件名"></label>
        <label class="button" :class="{ disabled: busy }"><Upload :size="16" aria-hidden="true" /> 选择 CSV 文件<input type="file" accept=".csv,text/csv,text/plain" hidden :disabled="busy" @change="onFile"></label>
        <select v-if="list.length" v-model="selectedId" aria-label="选择曲线">
          <option v-for="item in list" :key="item.id" :value="item.id">{{ item.name }}（{{ item.points.length }} 点）</option>
        </select>
        <button v-if="selected" class="button danger" type="button" @click="remove(selected)"><Trash2 :size="16" aria-hidden="true" /> 删除这条</button>
      </div>
      <p v-if="error" class="danger" role="alert">{{ error }}</p>
      <template v-if="chart">
        <svg :viewBox="`0 0 ${chart.W} ${chart.H}`" style="width:100%;height:auto" role="img" aria-label="数据曲线图">
          <line v-for="y in chart.gridY" :key="y" x1="52" :x2="chart.W - 12" :y1="y" :y2="y" stroke="var(--line)" stroke-width="1" />
          <text v-for="label in chart.yLabels" :key="label.text + label.y" x="46" :y="label.y + 4" text-anchor="end" font-size="11" fill="var(--muted)">{{ label.text }}</text>
          <text v-for="label in chart.xLabels" :key="label.text + label.x" :x="label.x" :y="chart.H - 6" text-anchor="middle" font-size="11" fill="var(--muted)">{{ label.text }}</text>
          <path v-for="line in chart.lines" :key="line.name" :d="line.d" fill="none" :stroke="line.color" stroke-width="1.6" />
        </svg>
        <div class="button-row">
          <span v-for="stat in columnStats" :key="stat.column" class="muted" style="font-size:.88rem">
            <i :style="{ background: stat.color }" class="curve-dot"></i>{{ stat.column }}：{{ stat.text }}
          </span>
        </div>
      </template>
      <p v-else class="muted">还没有导入曲线。</p>
    </div>
  </section>
</template>

<style scoped>
.curve-dot { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; }
.disabled { opacity: .55; pointer-events: none; }
</style>
