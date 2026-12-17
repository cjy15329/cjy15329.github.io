<script setup>
import { computed } from 'vue'

const props = defineProps({ projects: { type: Array, required: true } })
const dayMs = 86_400_000
const rows = computed(() => props.projects
  .filter(project => project.plannedStart != null || project.actualStart != null)
  .slice()
  .sort((a, b) => (a.plannedStart ?? a.actualStart) - (b.plannedStart ?? b.actualStart)))
const range = computed(() => {
  let min = Infinity
  let max = -Infinity
  for (const project of rows.value) {
    for (const t of [project.plannedStart, project.actualStart]) if (t != null) min = Math.min(min, t)
    for (const t of [project.plannedEnd, project.actualEnd]) if (t != null) max = Math.max(max, t)
  }
  if (!rows.value.length || !Number.isFinite(min)) {
    const now = Date.now()
    return { min: now - 7 * dayMs, max: now + 7 * dayMs }
  }
  const pad = Math.max((max - min) * 0.04, 3_600_000)
  return { min: min - pad, max: max + pad }
})
const pct = (t) => ((t - range.value.min) / (range.value.max - range.value.min)) * 100
const todayPct = computed(() => pct(Date.now()))
const fmtDay = (t) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).format(t)
const fmtFull = (t) => t == null ? '—' : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(t)
const ticks = computed(() => Array.from({ length: 5 }, (_, i) => ({
  pct: i * 25,
  label: fmtDay(range.value.min + (range.value.max - range.value.min) * i / 4),
})))
function barStyle(start, end) {
  if (start == null) return { display: 'none' }
  const left = pct(start)
  const right = pct(end ?? Date.now())
  return { left: left + '%', width: Math.max(right - left, 0.6) + '%' }
}
</script>

<template>
  <div class="glass panel gantt">
    <div class="gantt-legend muted">
      <span><i class="swatch swatch-plan"></i>计划</span>
      <span><i class="swatch swatch-actual"></i>实际</span>
      <span><i class="swatch swatch-abnormal"></i>异常</span>
      <span class="gantt-today-label">红线为今天</span>
    </div>
    <div class="gantt-head">
      <div class="gantt-name muted">试验</div>
      <div class="gantt-track gantt-ticks">
        <span v-for="tick in ticks" :key="tick.pct" :style="{ left: tick.pct + '%' }">{{ tick.label }}</span>
      </div>
    </div>
    <div v-for="project in rows" :key="project.id" class="gantt-row">
      <a class="gantt-name" :href="'#/projects/' + project.id" :title="project.name">{{ project.name }}</a>
      <div class="gantt-track">
        <div class="gantt-bar gantt-plan" :style="barStyle(project.plannedStart, project.plannedEnd)" :title="`计划 ${fmtFull(project.plannedStart)} → ${fmtFull(project.plannedEnd)}`"></div>
        <div
          v-if="project.actualStart != null"
          class="gantt-bar gantt-actual"
          :class="{ abnormal: project.status === 'abnormal' }"
          :style="barStyle(project.actualStart, project.actualEnd)"
          :title="`实际 ${fmtFull(project.actualStart)} → ${fmtFull(project.actualEnd)}`"
        ></div>
        <div v-if="todayPct >= 0 && todayPct <= 100" class="gantt-today" :style="{ left: todayPct + '%' }"></div>
      </div>
    </div>
    <p v-if="!rows.length" class="muted">暂无带时间的试验项目。</p>
  </div>
</template>

<style scoped>
.gantt { padding: 16px; overflow-x: auto; }
.gantt-legend { display: flex; gap: 16px; align-items: center; font-size: .85rem; margin-bottom: 10px; flex-wrap: wrap; }
.swatch { display: inline-block; width: 18px; height: 8px; border-radius: 4px; margin-right: 5px; vertical-align: middle; }
.swatch-plan { border: 1.5px solid var(--muted); }
.swatch-actual { background: var(--accent); }
.swatch-abnormal { background: var(--danger, #c0392b); }
.gantt-today-label { margin-left: auto; }
.gantt-head, .gantt-row { display: grid; grid-template-columns: 168px minmax(420px, 1fr); gap: 10px; align-items: center; }
.gantt-head { margin-bottom: 6px; }
.gantt-ticks { position: relative; height: 1.1em; font-size: .78rem; color: var(--muted); }
.gantt-ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.gantt-ticks span:first-child { transform: none; }
.gantt-ticks span:last-child { transform: translateX(-100%); }
.gantt-row { padding: 5px 0; border-top: 1px solid var(--line); }
.gantt-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .9rem; color: var(--text); text-decoration: none; }
a.gantt-name:hover { color: var(--accent); }
.gantt-track { position: relative; height: 26px; min-width: 420px; }
.gantt-bar { position: absolute; border-radius: 5px; }
.gantt-plan { top: 1px; height: 9px; border: 1.5px solid var(--muted); opacity: .75; }
.gantt-actual { top: 14px; height: 10px; background: var(--accent); }
.gantt-actual.abnormal { background: var(--danger, #c0392b); }
.gantt-today { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--danger, #c0392b); opacity: .65; }
</style>
