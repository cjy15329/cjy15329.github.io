<script setup>
import {ArrowLeft, Layers, Pencil, Plus, Trash2} from 'lucide-vue-next'
import {ref} from 'vue'
import {api, dateLabel} from '../lib.js'
import {confirmAction} from '../confirm.js'
import {progressPercent, projectTypeStyle, statusLabels, useProjectClock} from './project-meta.js'

const props = defineProps({task: {type: Object, required: true}})
const emit = defineEmits(['changed', 'edit', 'deleted', 'add-child'])
const now = useProjectClock()
const busy = ref(false)
const error = ref('')
const presetTypes = ['低温贮存', '低温工作', '干热贮存', '干热工作', '恒定湿热', '交变湿热', '温度变化']

async function addPresetSet() {
  if (busy.value) return
  const existing = new Set((props.task.children ?? []).map(child => child.type))
  const missing = presetTypes.filter(type => !existing.has(type))
  if (!missing.length) { error.value = '环境全套 7 种测试都已经有了。'; return }
  if (!await confirmAction({
    title: '一键添加环境全套',
    message: `为任务「${props.task.name}」添加 ${missing.length} 个具体测试（${missing.join('、')}）？计划开始为现在、时长 48h，之后可逐个编辑。`,
    confirmLabel: '添加',
  })) return
  busy.value = true
  error.value = ''
  try {
    const start = Date.now()
    for (const type of missing) {
      await api('/api/projects', {
        method: 'POST',
        body: {
          name: `${props.task.model || props.task.name} ${type}`,
          type, condition: '', criterion: props.task.criterion ?? '', notes: '',
          plannedStart: start, plannedEnd: start + 48 * 3_600_000,
          status: 'pending', inspectionIntervalHours: null, taskId: props.task.id,
          samples: props.task.model && props.task.sn ? [{model: props.task.model, sn: props.task.sn}] : [],
        },
      })
    }
    emit('changed')
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (busy.value || !await confirmAction({
    title: '删除测试任务',
    message: `删除任务「${props.task.name}」？下面的具体测试不会删除，会变成未归属试验。`,
    confirmLabel: '删除任务', danger: true,
  })) return
  busy.value = true
  try {
    await api(`/api/projects/tasks/${props.task.id}`, {method: 'DELETE'})
    emit('deleted')
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="task-detail">
    <div class="task-detail-top">
      <a class="task-back" href="#/projects"><ArrowLeft :size="17" aria-hidden="true" /> 测试任务</a>
      <div class="button-row">
        <button class="button" type="button" :disabled="busy" @click="emit('edit')"><Pencil :size="16" aria-hidden="true" /> 编辑任务</button>
        <button class="button" type="button" :disabled="busy" @click="addPresetSet"><Layers :size="16" aria-hidden="true" /> 一键环境全套</button>
        <button class="button primary" type="button" :disabled="busy" @click="emit('add-child')"><Plus :size="17" aria-hidden="true" /> 添加具体测试</button>
      </div>
    </div>
    <p v-if="error" role="alert" class="danger">{{ error }}</p>

    <header class="glass task-hero">
      <div class="task-hero-main">
        <div class="task-hero-meta">
          <span>{{ task.category }}</span>
          <span v-if="task.model">{{ task.model }}<template v-if="task.sn"> · SN {{ task.sn }}</template></span>
          <span>{{ task.childCount }} 个具体测试</span>
        </div>
        <h1>{{ task.name }}</h1>
        <p v-if="task.criterion">判定依据：{{ task.criterion }}</p>
        <p v-if="task.notes">{{ task.notes }}</p>
      </div>
      <div class="task-hero-metric">
        <span>总进度 {{ task.completedCount }}/{{ task.childCount }}</span>
        <strong>{{ task.progressPercent }}%</strong>
        <progress :value="task.progressPercent" max="100" aria-label="任务总进度" />
        <span class="muted">运行中 {{ task.runningCount }} · 异常 {{ task.abnormalCount }}</span>
      </div>
    </header>

    <section aria-labelledby="task-children-heading">
      <h2 id="task-children-heading">具体测试</h2>
      <div v-if="task.children?.length" class="task-children">
        <a
          v-for="child in task.children" :key="child.id"
          class="glass panel task-child" :href="`#/projects/${child.id}`"
          :style="projectTypeStyle(child.type)"
        >
          <div class="task-child-main">
            <strong>{{ child.name }}</strong>
            <span class="muted">{{ child.type }}<template v-if="child.condition"> · {{ child.condition }}</template></span>
            <span class="muted">计划 {{ dateLabel(child.plannedStart) }} → {{ dateLabel(child.plannedEnd) }}</span>
          </div>
          <div class="task-child-side">
            <span class="task-child-status" :data-status="child.status">{{ statusLabels[child.status] }}</span>
            <progress :value="progressPercent(child, now)" max="100" :aria-label="`${child.name} 进度`" />
          </div>
        </a>
      </div>
      <div v-else class="glass panel empty task-empty">
        <p>还没有具体测试。点「添加具体测试」逐个加，或「一键环境全套」一次生成 7 种。</p>
        <button class="button primary" type="button" @click="emit('add-child')"><Plus :size="17" aria-hidden="true" /> 添加具体测试</button>
      </div>
    </section>

    <button class="button task-delete" type="button" :disabled="busy" @click="remove"><Trash2 :size="16" aria-hidden="true" /> 删除任务</button>
  </div>
</template>

<style scoped>
.task-detail { display: grid; gap: 18px; min-width: 0; }
.task-detail-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.task-back { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--muted); text-decoration: none; }
.task-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(170px, .45fr); gap: 24px; padding: clamp(18px, 3.5vw, 33px); border-radius: 24px; }
.task-hero-meta { display: flex; gap: 11px; flex-wrap: wrap; color: var(--muted); font-size: .86rem; }
.task-hero h1 { font-size: clamp(1.5rem, 3.3vw, 2.5rem); margin: 8px 0 0; line-height: 1.2; overflow-wrap: anywhere; }
.task-hero p { margin: 8px 0 0; color: var(--muted); white-space: pre-line; overflow-wrap: anywhere; }
.task-hero-metric { display: grid; gap: 7px; align-content: center; padding-left: 20px; border-left: 1px solid var(--line); }
.task-hero-metric strong { font-size: clamp(1.85rem, 4vw, 2.85rem); line-height: 1.05; color: var(--accent); font-variant-numeric: tabular-nums; }
.task-hero-metric progress, .task-child-side progress { width: 100%; height: 5px; border: 0; border-radius: 9px; overflow: hidden; background: var(--line); }
.task-hero-metric progress::-webkit-progress-bar, .task-child-side progress::-webkit-progress-bar { background: var(--line); }
.task-hero-metric progress::-webkit-progress-value, .task-child-side progress::-webkit-progress-value { background: var(--accent); border-radius: 9px; }
.task-hero-metric progress::-moz-progress-bar, .task-child-side progress::-moz-progress-bar { background: var(--accent); border-radius: 9px; }
.task-detail h2 { margin: 0 0 13px; font-size: 1.25rem; font-weight: 700; }
.task-children { display: grid; gap: 12px; }
.task-child { display: grid; grid-template-columns: minmax(0, 1fr) minmax(130px, .35fr); gap: 16px; align-items: center; padding: 14px 17px; text-decoration: none; color: var(--text); border-left: 4px solid var(--project-color, var(--accent)); }
.task-child-main { display: grid; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
.task-child-main .muted { font-size: .86rem; }
.task-child-side { display: grid; gap: 8px; justify-items: end; }
.task-child-status { font-size: .86rem; color: var(--muted); }
.task-child-status[data-status="running"] { color: var(--accent); }
.task-child-status[data-status="abnormal"] { color: var(--danger); }
.task-child-status[data-status="completed"] { color: var(--success); }
.task-empty { display: grid; justify-items: center; gap: 13px; padding: 40px 20px; text-align: center; }
.task-delete { color: var(--danger); justify-self: start; }
@media (max-width: 600px) {
  .task-hero, .task-child { grid-template-columns: minmax(0, 1fr); }
  .task-hero-metric { border-left: 0; padding: 13px 0 0; border-top: 1px solid var(--line); }
  .task-child-side { justify-items: start; }
}
</style>
