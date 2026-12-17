<script setup>
import {Box, CalendarDays, Download, FlaskConical, LayoutGrid, Plus, Search} from 'lucide-vue-next'
import {computed, ref} from 'vue'
import ProjectCard from './ProjectCard.vue'
import ProjectCalendar from './ProjectCalendar.vue'
import ProjectDialog from './ProjectDialog.vue'
import {shanghaiMonth, statusLabels, useProjectClock} from './project-meta.js'

const props = defineProps({projects: {type: Array, required: true}, tasks: {type: Array, default: () => []}})
const now = useProjectClock()
const status = ref('')
const query = ref('')
const view = ref('list')
const calendarMonth = ref(shanghaiMonth())
const ledgerMonth = ref(calendarMonth.value)
const ledgerOpen = ref(false)
const ledgerUrl = computed(() => /^\d{4}-\d{2}$/.test(ledgerMonth.value) ? `/api/projects/ledger?month=${encodeURIComponent(ledgerMonth.value)}` : '')

function openLedger() {
  ledgerMonth.value = calendarMonth.value
  ledgerOpen.value = true
}
const unassigned = computed(() => props.projects.filter(project => project.taskId == null))
const visible = computed(() => unassigned.value.filter((project) => {
  if (status.value && status.value !== project.status) return false
  const term = query.value.trim().toLocaleLowerCase()
  if (!term) return true
  const sampleValues = (project.samples ?? []).flatMap(({model, sn}) => [model, sn])
  return [project.name, project.type, ...sampleValues].some((value) => value?.toLocaleLowerCase().includes(term))
}))
</script>

<template>
  <div class="project-list">
    <div class="page-heading project-list-heading">
      <h1>测试任务</h1>
      <div class="button-row">
        <a class="button" href="#/projects/samples"><Box :size="17" aria-hidden="true" /> 样品库</a>
        <button class="button" type="button" @click="openLedger"><Download :size="17" aria-hidden="true" /> 导出台账</button>
        <a class="button" href="#/projects/new"><Plus :size="18" aria-hidden="true" /> 新建试验</a>
        <a class="button primary" href="#/projects/task-new"><Plus :size="18" aria-hidden="true" /> 新建任务</a>
      </div>
    </div>

    <section v-if="tasks.length" class="task-section" aria-label="测试任务列表">
      <div class="project-grid">
        <a v-for="task in tasks" :key="task.id" class="glass panel task-card" :href="`#/projects/task-${task.id}`">
          <div class="task-card-head"><strong>{{ task.name }}</strong><span class="muted">{{ task.category }}</span></div>
          <span v-if="task.model" class="muted">{{ task.model }}<template v-if="task.sn"> · SN {{ task.sn }}</template></span>
          <span class="muted">{{ task.childCount }} 个具体测试 · 运行中 {{ task.runningCount }}<template v-if="task.abnormalCount"> · 异常 {{ task.abnormalCount }}</template></span>
          <div class="task-card-progress"><progress :value="task.progressPercent" max="100" :aria-label="`${task.name} 总进度`" /><span>{{ task.completedCount }}/{{ task.childCount }} · {{ task.progressPercent }}%</span></div>
        </a>
      </div>
    </section>
    <h2 v-if="tasks.length" class="unassigned-heading">未归属试验</h2>

    <div class="project-filters">
      <div class="project-view-switch" role="group" aria-label="项目视图">
        <button class="button" type="button" :aria-pressed="view === 'list'" @click="view = 'list'"><LayoutGrid :size="16" aria-hidden="true" /> 列表</button>
        <button class="button" type="button" :aria-pressed="view === 'calendar'" @click="view = 'calendar'"><CalendarDays :size="16" aria-hidden="true" /> 月历</button>
      </div>
      <label v-if="projects.length" class="project-search">
        <Search :size="17" aria-hidden="true" />
        <input v-model="query" type="search" placeholder="搜索名称、型号或 SN" aria-label="搜索试验项目" />
      </label>
      <div v-if="projects.length" class="project-status-filters" role="group" aria-label="按试验状态筛选">
        <button class="project-filter" type="button" :aria-pressed="!status" @click="status = ''">全部</button>
        <button
          v-for="(label, value) in statusLabels"
          :key="value"
          class="project-filter"
          type="button"
          :aria-pressed="status === value"
          @click="status = value"
        >{{ label }}</button>
      </div>
    </div>

    <ProjectCalendar v-if="view === 'calendar'" v-model="calendarMonth" :projects="visible" />
    <div v-else-if="visible.length" class="project-grid">
      <ProjectCard v-for="project in visible" :key="project.id" :project="project" :now="now" />
    </div>
    <div v-else class="glass panel empty project-empty">
      <FlaskConical :size="33" aria-hidden="true" />
      <strong>{{ unassigned.length ? '没有匹配的试验' : tasks.length ? '没有未归属试验' : '还没有测试任务' }}</strong>
      <p>{{ unassigned.length ? '换个筛选条件或关键词试试。' : tasks.length ? '所有试验都已归到任务下面。' : '先建一个测试任务，再往下面添加低温贮存、高温工作等具体测试。' }}</p>
      <button v-if="status || query" class="button" type="button" @click="status = ''; query = ''">清空筛选</button>
      <a v-else-if="!tasks.length" class="button" href="#/projects/task-new">新建任务</a>
    </div>
    <ProjectDialog v-if="ledgerOpen" title="导出台账" @close="ledgerOpen = false">
      <div class="ledger-form">
        <label class="field"><span>选择月份</span><input v-model="ledgerMonth" type="month" aria-label="选择台账月份" /></label>
        <div class="button-row">
          <button class="button" type="button" @click="ledgerOpen = false">取消</button>
          <a v-if="ledgerUrl" class="primary" :href="ledgerUrl" download @click="ledgerOpen = false">下载 Excel</a>
          <button v-else class="primary" type="button" disabled>下载 Excel</button>
        </div>
      </div>
    </ProjectDialog>
  </div>
</template>

<style scoped>
.project-list-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; }
.project-list-heading h1 { margin: 0; }
.project-filters { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; margin: 23px 0 18px; }
.project-status-filters { display: flex; flex-wrap: wrap; gap: 5px; width: 100%; }
.project-view-switch { display: flex; gap: 6px; }
.project-view-switch [aria-pressed="true"] { color: var(--accent); border-color: var(--accent); }
.project-filter { min-height: 44px; color: var(--muted); background: transparent; border: 1px solid transparent; border-radius: 11px; padding: 7px 11px; cursor: pointer; }
.project-filter:hover { color: var(--text); }
.project-filter[aria-pressed="true"] { color: var(--text); background: var(--surface); border-color: var(--line); }
.project-search { display: flex; align-items: center; gap: 8px; position: relative; color: var(--muted); }
.project-search svg { position: absolute; left: 12px; pointer-events: none; }
.project-search input { padding-left: 37px; }
.project-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 14px; }
.project-empty { display: grid; justify-items: center; gap: 13px; padding: 54px 20px; margin-top: 18px; }
.project-empty p { margin: 0; }
.ledger-form { display: grid; gap: 14px; }
.ledger-form .button-row { justify-content: flex-end; }
.project-empty > svg { color: var(--accent); }
.task-section { margin-top: 18px; }
.task-card { display: grid; gap: 7px; padding: 16px 18px; text-decoration: none; color: var(--text); }
.task-card-head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; overflow-wrap: anywhere; }
.task-card .muted { font-size: .86rem; overflow-wrap: anywhere; }
.task-card-progress { display: flex; align-items: center; gap: 10px; font-size: .84rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.task-card-progress progress { flex: 1; height: 5px; border: 0; border-radius: 9px; overflow: hidden; background: var(--line); }
.task-card-progress progress::-webkit-progress-bar { background: var(--line); }
.task-card-progress progress::-webkit-progress-value { background: var(--accent); border-radius: 9px; }
.task-card-progress progress::-moz-progress-bar { background: var(--accent); border-radius: 9px; }
.unassigned-heading { margin: 26px 0 0; font-size: 1.25rem; font-weight: 700; }
@media (max-width: 640px) { .project-search { width: 100%; } }
</style>
