<script setup>
import {ArrowLeft, Box, CalendarDays, ClipboardCheck, ClipboardList, Images, Info, List, Pencil, Play, Square, Trash2} from 'lucide-vue-next'
import {computed, ref} from 'vue'
import {api, dateLabel} from '../lib.js'
import {confirmAction} from '../confirm.js'
import GlassDropdown from '../GlassDropdown.vue'
import {defaultPhrases, inspectionDue, isActive, isOverdue, progressPercent, projectTypeStyle, remainingTime, statusLabels, useProjectClock} from './project-meta.js'
import ProjectDialog from './ProjectDialog.vue'
import ProjectIssues from './ProjectIssues.vue'
import ProjectLightbox from './ProjectLightbox.vue'
import ProjectPhotos from './ProjectPhotos.vue'
import ProjectTimeline from './ProjectTimeline.vue'

const props = defineProps({
  project: {type: Object, required: true},
  settings: {type: Object, default: () => ({})},
  initialInspection: Boolean,
  initialRecord: Boolean,
})
const emit = defineEmits(['changed', 'edit', 'deleted'])
const now = useProjectClock()
const section = ref('timeline')
const busy = ref(false)
const error = ref('')
const message = ref('')
const timelineRequest = ref(null)
const selectedPhoto = ref(null)
const modal = ref('')
const conclusion = ref('')
const templateName = ref('')

const active = computed(() => isActive(props.project))
const overdue = computed(() => isOverdue(props.project, now.value))
const due = computed(() => inspectionDue(props.project, now.value))
const progress = computed(() => progressPercent(props.project, now.value))
const sections = computed(() => [
  {id: 'timeline', label: '时间轴', icon: List},
  {id: 'issues', label: '问题清单', icon: ClipboardList, count: props.project.issues?.length},
  {id: 'gallery', label: '相册', icon: Images, count: props.project.photos?.length},
  {id: 'info', label: '项目资料', icon: Info},
])

const dateFields = [
  {label: '计划开始', key: 'plannedStart'}, {label: '计划结束', key: 'plannedEnd'},
  {label: '实际开始', key: 'actualStart'}, {label: '实际结束', key: 'actualEnd'},
]

function openRecord(type, issueId) {
  section.value = 'timeline'
  timelineRequest.value = {type, issueId: issueId == null ? '' : String(issueId)}
}

async function perform(action) {
  if (busy.value) return
  message.value = ''
  error.value = ''
  busy.value = true
  try {
    await action()
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}

function lifecycle(action) {
  return perform(async () => {
    const body = action === 'end' ? {conclusion: conclusion.value} : {}
    const result = await api(`/api/projects/${props.project.id}/${action}`, {method: 'POST', body})
    modal.value = ''
    emit('changed', result)
  })
}

function draftConclusion() {
  return perform(async () => {
    const draft = await api(`/api/projects/${props.project.id}/conclusion-draft`)
    conclusion.value = draft.conclusion
    modal.value = 'conclusion'
  })
}

function copyProject() {
  return perform(async () => {
    const copied = await api(`/api/projects/${props.project.id}/copy`, {method: 'POST', body: {}})
    window.location.hash = `#/projects/${copied.id}`
  })
}

function openTemplate() {
  error.value = ''
  templateName.value = props.project.name
  modal.value = 'template'
}

function saveTemplate() {
  return perform(async () => {
    const template = await api(`/api/projects/${props.project.id}/template`, {method: 'POST', body: {name: templateName.value.trim()}})
    modal.value = ''
    message.value = `已保存模板「${template.name}」。`
  })
}

async function remove() {
  if (busy.value || !await confirmAction({
    title: '删除项目', message: `删除「${props.project.name}」及其试验记录与照片？`,
    confirmLabel: '删除项目', danger: true,
  })) return
  await perform(async () => {
    await api(`/api/projects/${props.project.id}`, {method: 'DELETE'})
    emit('deleted')
  })
}
</script>

<template>
  <div class="project-detail">
    <div class="project-detail-top">
      <a class="project-back" href="#/projects"><ArrowLeft :size="17" aria-hidden="true" /> 试验项目</a>
      <div class="button-row project-detail-actions">
        <button class="button" type="button" @click="emit('edit')"><Pencil :size="16" aria-hidden="true" /> 编辑项目</button>
        <GlassDropdown label="导出">
          <a :href="`/api/projects/${project.id}/export/xlsx`" download>Excel 记录表</a>
          <a :href="`/api/projects/${project.id}/export/zip`" download>Excel 与原图 ZIP</a>
          <a :href="`/api/projects/${project.id}/export/json`" download>结构化 JSON</a>
        </GlassDropdown>
        <GlassDropdown label="更多">
          <button type="button" :disabled="busy" @click="copyProject">复制为新项目</button>
          <button type="button" :disabled="busy" @click="openTemplate">存为模板</button>
        </GlassDropdown>
        <button v-if="project.status === 'pending'" class="button primary" type="button" :disabled="busy" @click="lifecycle('start')">
          <Play :size="16" aria-hidden="true" /> 开始试验
        </button>
        <button v-else-if="active" class="button primary" type="button" :disabled="busy" @click="draftConclusion">
          <Square :size="15" aria-hidden="true" /> 结束试验
        </button>
      </div>
    </div>
    <p v-if="error && !modal" role="alert" class="danger project-detail-error">{{ error }}</p>
    <p v-if="message" role="status" class="success project-detail-error">{{ message }}</p>

    <header class="glass project-detail-hero" :data-overdue="overdue" :style="projectTypeStyle(project.type)">
      <div class="project-hero-content">
        <div class="project-hero-meta">
          <span class="project-hero-status" :data-status="overdue ? 'overdue' : project.status">{{ overdue ? '已超时' : statusLabels[project.status] }}</span>
          <span>{{ project.type }}</span>
          <span v-if="project.samples?.length">{{ project.samples.length }} 台样品</span>
        </div>
        <h1>{{ project.name }}</h1>
        <p v-if="project.condition">{{ project.condition }}</p>
      </div>
      <div class="project-hero-metric">
        <template v-if="active && project.plannedEnd != null">
          <span class="project-metric-label">{{ overdue ? '超时' : '距试验结束' }}</span>
          <strong>{{ remainingTime(project.plannedEnd, now) }}</strong>
          <progress :value="progress" max="100" aria-label="试验进度" />
          <span class="project-metric-end">计划结束 {{ dateLabel(project.plannedEnd) }}</span>
        </template>
        <div v-if="active" class="project-detail-inspection">
          <span v-if="project.nextInspectionAt != null" class="project-metric-label" :class="{warning: due}">{{ due ? '巡检已到期' : `下次巡检 ${dateLabel(project.nextInspectionAt)}` }}</span>
          <button class="button" type="button" @click="openRecord('inspection')"><ClipboardCheck :size="16" aria-hidden="true" /> 记巡检</button>
        </div>
        <template v-else>
          <span class="project-metric-label"><CalendarDays :size="16" aria-hidden="true" /> {{ project.actualEnd != null ? '实际结束' : '计划结束' }}</span>
          <time>{{ dateLabel(project.actualEnd ?? project.plannedEnd) }}</time>
        </template>
      </div>
    </header>

    <nav class="project-tabs" aria-label="试验详情">
      <button
        v-for="item in sections"
        :key="item.id"
        type="button"
        :aria-pressed="section === item.id"
        @click="section = item.id"
      >
        <component :is="item.icon" :size="17" aria-hidden="true" />
        {{ item.label }}<small v-if="item.count">{{ item.count }}</small>
      </button>
    </nav>

    <ProjectTimeline
      v-show="section === 'timeline'"
      :project="project"
      :request="timelineRequest"
      :initial-type="initialInspection ? 'inspection' : initialRecord ? 'note' : ''"
      :phrases="settings.timelinePhrases ?? defaultPhrases"
      :compression="settings.compressPhotos !== false"
      @changed="emit('changed', $event)"
      @open-photo="selectedPhoto = $event"
    />
    <ProjectIssues v-show="section === 'issues'" :project="project" @changed="emit('changed', $event)" @handle="openRecord('handling', $event)" @record-abnormal="openRecord('abnormal')" @open-photo="selectedPhoto = $event" />
    <section v-if="section === 'gallery'" class="project-gallery" aria-labelledby="gallery-heading">
      <h2 id="gallery-heading">项目相册</h2>
      <div class="glass panel project-gallery-panel">
        <ProjectPhotos v-if="project.photos?.length" :photos="project.photos" gallery @open="selectedPhoto = $event" />
        <div v-else class="empty project-gallery-empty">
          <Images :size="30" aria-hidden="true" />
          <p>还没有照片。</p>
          <button class="button" type="button" @click="openRecord('note')">添加照片记录</button>
        </div>
      </div>
    </section>
    <section v-if="section === 'info'" class="project-information" aria-labelledby="project-info-heading">
      <h2 id="project-info-heading">项目资料</h2>
      <div class="project-information-grid">
        <article class="glass panel project-info-panel">
          <h3>试验时间</h3>
          <dl class="project-date-list">
            <div v-for="field in dateFields" :key="field.key">
              <dt>{{ field.label }}</dt><dd>{{ dateLabel(project[field.key]) }}</dd>
            </div>
            <div>
              <dt>巡检间隔</dt>
              <dd>{{ project.inspectionIntervalHours == null ? '采用默认值' : project.inspectionIntervalHours ? `${project.inspectionIntervalHours} 小时` : '关闭' }}</dd>
            </div>
            <div><dt>已删除时间轴记录</dt><dd>{{ project.deletedTimelineCount ?? 0 }} 条</dd></div>
          </dl>
        </article>
        <article class="glass panel project-info-panel">
          <h3>样品</h3>
          <ul v-if="project.samples?.length" class="project-sample-list">
            <li v-for="(sample, index) in project.samples" :key="sample.id ?? index">
              <strong>{{ sample.model }}</strong><span>SN {{ sample.sn }}</span>
            </li>
          </ul>
          <div v-else class="empty plain-empty"><Box :size="19" aria-hidden="true" /><p>暂无样品</p><button class="button" @click="emit('edit')">添加样品</button></div>
        </article>
        <article class="glass panel project-info-panel">
          <h3>判定依据</h3><p>{{ project.criterion || '—' }}</p>
        </article>
        <article class="glass panel project-info-panel">
          <h3>备注</h3><p>{{ project.notes || '—' }}</p>
        </article>
        <article class="glass panel project-info-panel project-conclusion">
          <h3>结论小结</h3><p>{{ project.conclusion || '—' }}</p>
        </article>
      </div>
      <button class="button project-delete" type="button" :disabled="busy" @click="remove"><Trash2 :size="16" aria-hidden="true" /> 删除项目</button>
    </section>
    <ProjectLightbox v-if="selectedPhoto != null" :initial-id="selectedPhoto" :project="project" @close="selectedPhoto = null" @changed="emit('changed', $event)" />
    <ProjectDialog v-if="modal === 'conclusion'" title="结束试验" :busy="busy" @close="modal = ''">
      <form class="project-detail-dialog-form" @submit.prevent="lifecycle('end')">
        <label class="field"><span>结论小结</span><textarea v-model="conclusion" rows="8" maxlength="8000" autofocus /></label>
        <p v-if="error" class="danger" role="alert">{{ error }}</p>
        <div class="button-row"><button class="button" type="button" :disabled="busy" @click="modal = ''">取消</button><button class="primary" type="submit" :disabled="busy">保存并结束</button></div>
      </form>
    </ProjectDialog>
    <ProjectDialog v-if="modal === 'template'" title="存为模板" :busy="busy" @close="modal = ''">
      <form class="project-detail-dialog-form" @submit.prevent="saveTemplate">
        <label class="field"><span>模板名称</span><input v-model="templateName" maxlength="160" required autofocus /></label>
        <p v-if="error" class="danger" role="alert">{{ error }}</p>
        <div class="button-row"><button class="button" type="button" :disabled="busy" @click="modal = ''">取消</button><button class="primary" type="submit" :disabled="busy">保存模板</button></div>
      </form>
    </ProjectDialog>
  </div>
</template>

<style scoped>
.project-detail { display: grid; gap: 18px; min-width: 0; }
.project-detail-top, .project-hero-meta { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.project-detail-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.project-back { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--muted); text-decoration: none; }
.project-back:hover { color: var(--text); }
.project-detail-error { margin: 0; }
.project-detail-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(170px, .45fr); align-items: center; gap: 24px; padding: clamp(18px, 3.5vw, 33px); border-radius: 24px; --timer-color: var(--project-color); }
.project-detail-hero[data-overdue="true"] { --timer-color: var(--danger); --glass-fill: linear-gradient(150deg, color-mix(in srgb, var(--danger) 15%, var(--glass-top)), color-mix(in srgb, var(--danger) 5%, var(--glass-bottom))); }
.project-hero-meta { justify-content: flex-start; color: var(--muted); font-size: .86rem; }
.project-hero-meta span + span { padding-left: 11px; border-left: 1px solid var(--line); }
.project-hero-status { display: inline-flex; align-items: center; gap: 7px; }
.project-hero-status::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.project-hero-status[data-status="running"] { color: var(--project-color); }
.project-hero-status[data-status="abnormal"], .project-hero-status[data-status="overdue"] { color: var(--danger); }
.project-hero-status[data-status="completed"] { color: var(--success); }
.project-hero-content { min-width: 0; overflow-wrap: anywhere; }
.project-hero-content h1 { font-size: clamp(1.58rem, 3.3vw, 2.7rem); margin: 8px 0 0; line-height: 1.2; }
.project-hero-content p { margin: 8px 0 0; color: var(--muted); white-space: pre-line; }
.project-hero-metric { display: grid; gap: 7px; padding-left: 20px; border-left: 1px solid var(--line); }
.project-hero-metric strong { font-size: clamp(1.85rem, 4vw, 2.85rem); letter-spacing: -.045em; font-variant-numeric: tabular-nums; font-weight: 560; line-height: 1.05; color: var(--timer-color); }
.project-metric-label, .project-metric-end { display: inline-flex; align-items: center; gap: 6px; font-size: .84rem; color: var(--muted); }
.project-metric-label.warning { color: var(--warning); }
.project-detail-inspection { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; justify-content: space-between; }
.project-hero-metric progress { width: 100%; height: 5px; border: 0; border-radius: 9px; overflow: hidden; background: var(--line); }
.project-hero-metric progress::-webkit-progress-bar { background: var(--line); }
.project-hero-metric progress::-webkit-progress-value { background: var(--timer-color); border-radius: 9px; }
.project-hero-metric progress::-moz-progress-bar { background: var(--timer-color); border-radius: 9px; }
.project-tabs { display: flex; flex-wrap: wrap; gap: 5px; border-bottom: 1px solid var(--line); }
.project-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 45px; padding: 7px 11px; color: var(--muted); border: 0; border-bottom: 2px solid transparent; background: transparent; cursor: pointer; font-size: .92rem; }
.project-tabs button:hover { color: var(--text); }
.project-tabs button[aria-pressed="true"] { border-bottom-color: var(--accent); color: var(--text); }
.project-tabs small { font-size: .75rem; color: var(--muted); }
.project-gallery h2, .project-information h2 { margin: 0 0 13px; font-size: 1.25rem; font-weight: 700; }
.project-gallery-panel { padding: 17px; }
.project-gallery-empty { text-align: center; color: var(--muted); padding: 20px 0; flex-wrap: wrap; }
.project-gallery-empty > svg { color: var(--accent); }
.project-information-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px; }
.project-info-panel { padding: 17px; min-width: 0; }
.project-info-panel h3 { font-size: 1.25rem; font-weight: 700; margin: 0 0 10px; }
.project-conclusion { grid-column: 1 / -1; }
.project-info-panel p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.project-date-list { display: grid; gap: 6px; margin: 0; }
.project-date-list div { display: flex; justify-content: space-between; gap: 7px; flex-wrap: wrap; }
.project-date-list dt { color: var(--muted); }
.project-date-list dd { margin: 0; }
.project-sample-list { margin: 0; padding: 0; list-style: none; }
.project-sample-list li { display: grid; gap: 5px; padding: 7px 0; overflow-wrap: anywhere; }
.project-sample-list li + li { border-top: 1px solid var(--line); }
.project-sample-list span { color: var(--muted); }
.project-delete { color: var(--danger); margin-top: 14px; }
.project-detail-dialog-form { display: grid; gap: 10px; }
.project-detail-dialog-form p { margin: 0; }
.project-detail-dialog-form .button-row { justify-content: flex-end; }
@media (max-width: 600px) {
  .project-detail { gap: 13px; }
  .project-detail-hero, .project-information-grid { grid-template-columns: minmax(0, 1fr); }
  .project-detail-hero { gap: 14px; }
  .project-hero-metric { border-left: 0; padding: 13px 0 0; border-top: 1px solid var(--line); }
  .project-tabs { gap: 0; }
  .project-tabs button { padding: 7px; font-size: .85rem; }
}
@media (max-width: 365px) { .project-tabs button > svg { display: none; } }
</style>
