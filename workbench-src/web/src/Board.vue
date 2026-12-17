<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, FlaskConical, TriangleAlert } from 'lucide-vue-next'
import { api } from './lib.js'
import { isActive, progressPercent } from './projects/project-meta.js'

const projects = ref([])
const now = ref(Date.now())
let clockTimer = null
let refreshTimer = null

const active = computed(() => projects.value.filter(isActive)
  .sort((a, b) => (a.plannedEnd ?? Infinity) - (b.plannedEnd ?? Infinity)))
const upcoming = computed(() => projects.value
  .filter(project => project.status === 'pending' && project.plannedStart != null
    && project.plannedStart > now.value && project.plannedStart - now.value < 24 * 3_600_000)
  .sort((a, b) => a.plannedStart - b.plannedStart))
const abnormalCount = computed(() => active.value.filter(project => project.status === 'abnormal').length)

function countdown(project) {
  if (project.plannedEnd == null) return '未设计划结束'
  const diff = project.plannedEnd - now.value
  const abs = Math.abs(diff)
  const days = Math.floor(abs / 86_400_000)
  const hours = Math.floor((abs % 86_400_000) / 3_600_000)
  const minutes = Math.floor((abs % 3_600_000) / 60_000)
  const seconds = Math.floor((abs % 60_000) / 1000)
  const pad = (value) => String(value).padStart(2, '0')
  const body = `${days ? days + '天 ' : ''}${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  return diff < 0 ? `已超时 ${body}` : `剩余 ${body}`
}
const clock = computed(() => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}).format(now.value))
const dateText = computed(() => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long',
}).format(now.value))
const fmtTime = (t) => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(t)

async function load() {
  try { projects.value = await api('/api/projects') } catch { /* 看板保持上次数据 */ }
}
onMounted(() => {
  load()
  clockTimer = setInterval(() => { now.value = Date.now() }, 1000)
  refreshTimer = setInterval(load, 30_000)
})
onUnmounted(() => { clearInterval(clockTimer); clearInterval(refreshTimer) })
</script>

<template>
  <div class="board">
    <header class="board-head">
      <div>
        <p class="board-date">{{ dateText }}</p>
        <p class="board-clock">{{ clock }}</p>
      </div>
      <div class="board-stats">
        <div><strong>{{ active.length }}</strong><span>进行中</span></div>
        <div :class="{ danger: abnormalCount }"><strong>{{ abnormalCount }}</strong><span>异常</span></div>
        <div><strong>{{ upcoming.length }}</strong><span>24h 内开始</span></div>
      </div>
      <a class="board-exit" href="#/"><ArrowLeft :size="18" /> 返回工作台</a>
    </header>
    <div v-if="active.length" class="board-grid">
      <article v-for="project in active" :key="project.id" class="board-card" :class="{ abnormal: project.status === 'abnormal', overdue: project.plannedEnd != null && project.plannedEnd < now }">
        <div class="board-card-top">
          <span class="board-type">{{ project.type }}</span>
          <span v-if="project.status === 'abnormal'" class="board-abnormal"><TriangleAlert :size="17" /> 异常</span>
        </div>
        <h2>{{ project.name }}</h2>
        <p class="board-samples">{{ (project.samples ?? []).map(sample => `${sample.model} · ${sample.sn}`).join('　') || '无样品信息' }}</p>
        <p class="board-countdown">{{ countdown(project) }}</p>
        <div class="board-progress"><i :style="{ width: progressPercent(project, now) + '%' }"></i></div>
        <p class="board-times">开始 {{ project.actualStart ? fmtTime(project.actualStart) : '—' }} · 计划结束 {{ project.plannedEnd ? fmtTime(project.plannedEnd) : '—' }}</p>
      </article>
    </div>
    <div v-else class="board-empty">
      <FlaskConical :size="44" />
      <p>当前没有进行中的试验</p>
    </div>
    <footer v-if="upcoming.length" class="board-upcoming">
      <strong>即将开始：</strong>
      <span v-for="project in upcoming" :key="project.id">{{ project.name }}（{{ fmtTime(project.plannedStart) }}）</span>
    </footer>
  </div>
</template>

<style scoped>
:global(.app-shell.board-mode .sidebar) { display: none; }
:global(.app-shell.board-mode .topbar) { display: none; }
:global(.app-shell.board-mode .app-content) { margin: 0 !important; }
:global(.app-shell.board-mode .workspace) { padding: 0; height: 100dvh; overflow: auto; }
.board { min-height: 100dvh; padding: 26px clamp(16px, 3vw, 40px); background: radial-gradient(1100px 600px at 15% -10%, #33505f 0%, transparent 60%), linear-gradient(160deg, #141e24, #1d262c 55%, #131a1f); color: #e8f0f3; box-sizing: border-box; }
.board-head { display: flex; align-items: center; gap: 28px; flex-wrap: wrap; margin-bottom: 22px; }
.board-date { margin: 0; color: #9fb6c0; font-size: 1.05rem; }
.board-clock { margin: 0; font-size: 3rem; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
.board-stats { display: flex; gap: 14px; margin-left: auto; }
.board-stats div { background: rgba(255, 255, 255, .07); border: 1px solid rgba(255, 255, 255, .14); border-radius: 14px; padding: 10px 20px; text-align: center; }
.board-stats strong { display: block; font-size: 1.9rem; line-height: 1; }
.board-stats span { color: #9fb6c0; font-size: .85rem; }
.board-stats .danger strong { color: #ff8a75; }
.board-exit { color: #cfe0e8; text-decoration: none; border: 1px solid rgba(255, 255, 255, .25); padding: 9px 16px; border-radius: 999px; display: inline-flex; gap: 6px; align-items: center; }
.board-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 430px), 1fr)); gap: 18px; }
.board-card { background: rgba(255, 255, 255, .06); border: 1px solid rgba(255, 255, 255, .13); border-radius: 20px; padding: 20px 22px; }
.board-card.abnormal { border-color: rgba(255, 120, 95, .65); }
.board-card.overdue .board-countdown { color: #ff8a75; }
.board-card-top { display: flex; justify-content: space-between; align-items: center; }
.board-type { background: rgba(120, 180, 210, .22); color: #a9cfe0; padding: 3px 12px; border-radius: 999px; font-size: .9rem; }
.board-abnormal { color: #ff8a75; display: inline-flex; gap: 5px; align-items: center; font-weight: 600; }
.board-card h2 { margin: 12px 0 4px; font-size: 1.65rem; overflow-wrap: anywhere; }
.board-samples { margin: 0; color: #9fb6c0; }
.board-countdown { margin: 14px 0 10px; font-size: 2.5rem; font-weight: 700; font-variant-numeric: tabular-nums; color: #bfe3f2; }
.board-progress { height: 9px; border-radius: 99px; background: rgba(255, 255, 255, .13); overflow: hidden; }
.board-progress i { display: block; height: 100%; background: linear-gradient(90deg, #5b93ad, #8fc3da); border-radius: 99px; transition: width 1s linear; }
.board-times { margin: 10px 0 0; color: #9fb6c0; font-size: .92rem; }
.board-empty { text-align: center; color: #9fb6c0; padding: 12vh 0; display: grid; justify-items: center; gap: 10px; font-size: 1.2rem; }
.board-upcoming { margin-top: 20px; color: #cfe0e8; display: flex; gap: 16px; flex-wrap: wrap; font-size: 1.02rem; }
</style>
