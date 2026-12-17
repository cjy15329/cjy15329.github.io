<script setup>
import {ArrowDownUp, Camera, ImagePlus, List, Mic, Pencil, Send, Trash2, X} from 'lucide-vue-next'
import {computed, nextTick, onMounted, onUnmounted, reactive, ref, watch} from 'vue'
import {api, dateLabel, localInput, toTimestamp} from '../lib.js'
import {confirmAction} from '../confirm.js'
import {defaultPhrases, isActive, issueStatusLabels, severityLabels, timelineLabels} from './project-meta.js'
import {isHeic, makeUploadKey, photoAccept, preparePhoto, uploadPhoto} from './photo-upload.js'
import ProjectPhotos from './ProjectPhotos.vue'

const props = defineProps({
  project: {type: Object, required: true},
  initialIssueId: {type: String, default: ''},
  initialType: {type: String, default: ''},
  request: {type: Object, default: null},
  phrases: {type: Array, default: () => defaultPhrases},
  compression: {type: Boolean, default: true},
})
const emit = defineEmits(['changed', 'open-photo'])
const form = reactive({
  type: props.initialIssueId ? 'handling' : props.initialType || 'note', content: '', timestamp: '', issueId: props.initialIssueId, severity: 'abnormal',
  markAbnormal: true, affectsConclusion: false, issueStatus: 'working',
})
const reverse = ref(true)
const photos = ref([])
const uploads = ref([])
const compress = ref(props.compression)
watch(() => props.compression, (value) => { compress.value = value })
const busy = ref(false)
const error = ref('')
const actionError = ref('')
const edit = ref(null)
const editError = ref('')
const galleryInput = ref(null)
const cameraInput = ref(null)
const composer = ref(null)
const speaking = ref(false)
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
let recognition
const isIssue = computed(() => form.type === 'abnormal' || form.type === 'handling')
const entries = computed(() => [...(props.project.timeline ?? [])].sort((a, b) => (
  reverse.value ? b.timestamp - a.timestamp || b.id - a.id : a.timestamp - b.timestamp || a.id - b.id
)))
const runStart = computed(() => props.project.actualStart ?? props.project.plannedStart ?? null)
const totalHours = computed(() => {
  const end = props.project.plannedEnd
  return runStart.value != null && end != null && end > runStart.value ? (end - runStart.value) / 3_600_000 : null
})
function elapsedLabel(entry) {
  if (runStart.value == null) return ''
  const hours = (entry.timestamp - runStart.value) / 3_600_000
  if (hours < 0) return ''
  const text = hours < 10 ? hours.toFixed(1) : String(Math.round(hours))
  return `已运行 ${text}h`
}
function nodeStyle(entry) {
  if (runStart.value == null || !totalHours.value) return {}
  const pct = Math.min(100, Math.max(0, ((entry.timestamp - runStart.value) / 3_600_000 / totalHours.value) * 100))
  return {left: pct + '%'}
}
const mayMarkAbnormal = computed(() => ['running', 'abnormal'].includes(props.project.status))
const visibleTypes = computed(() => [
  'inspection', 'abnormal', 'handling', 'note',
  ...(!entries.value.some(entry => entry.type === 'start') && props.project.status !== 'cancelled' ? ['start'] : []),
  ...((isActive(props.project) || props.project.actualEnd != null) ? ['end'] : []),
])

onMounted(() => {
  if (props.initialIssueId || props.initialType) composer.value?.focus()
})

watch(() => props.request, async (request) => {
  if (!request) return
  if (request.type) {
    form.type = request.type
    form.issueId = request.issueId ?? ''
  }
  await nextTick()
  composer.value?.focus()
})

function speak() {
  if (speaking.value) {
    recognition?.stop()
    return
  }
  if (!SpeechRecognition) return
  error.value = ''
  try {
    recognition = new SpeechRecognition()
    recognition.lang = 'zh-CN'
    recognition.onresult = (event) => {
      const text = event.results[event.resultIndex]?.[0]?.transcript ?? ''
      form.content = [form.content.trim(), text.trim()].filter(Boolean).join('\n').slice(0, 8000)
      composer.value?.focus()
    }
    recognition.onerror = (event) => {
      if (event.error !== 'aborted') error.value = event.error === 'not-allowed' ? '请允许使用麦克风后重试。' : '语音识别暂不可用，请手动输入。'
    }
    recognition.onend = () => { speaking.value = false }
    recognition.start()
    speaking.value = true
  } catch {
    error.value = '无法启动语音识别，请手动输入。'
  }
}

function choosePhotos(event) {
  error.value = ''
  for (const file of event.target.files) {
    if (file.size > 20 * 1024 * 1024) {
      error.value = `${file.name} 超过单张 20 MB 的上传限制。`
      continue
    }
    if (photos.value.length >= 8) {
      error.value = '一条记录最多附 8 张照片。'
      break
    }
    photos.value.push({id: makeUploadKey(), file, url: isHeic(file) ? '' : URL.createObjectURL(file)})
  }
  event.target.value = ''
}

function removePhoto(selected) {
  if (selected.url) URL.revokeObjectURL(selected.url)
  photos.value = photos.value.filter(({id}) => selected.id !== id)
}

onUnmounted(() => {
  recognition?.abort()
  for (const photo of photos.value) if (photo.url) URL.revokeObjectURL(photo.url)
})

async function runUpload(job) {
  if (job.state === 'uploading') return
  job.state = 'uploading'
  job.error = ''
  job.progress = 0
  try {
    job.payload ??= await preparePhoto(job.file, job.compress)
    const target = `/api/projects/${props.project.id}/timeline/${job.entryId}/photos`
    const result = await uploadPhoto(target, job.payload, job.id, (progress) => { job.progress = progress })
    uploads.value = uploads.value.filter(item => item.id !== job.id)
    emit('changed', result)
  } catch (caught) {
    job.state = 'failed'
    job.error = caught.message
  }
}

async function submit() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    const content = form.content.trim()
    const body = {type: form.type, content}
    if (form.timestamp) body.timestamp = toTimestamp(form.timestamp)
    if (!content && photos.value.length) body.pendingPhotos = true
    if (form.type === 'abnormal' || (form.type === 'handling' && !form.issueId)) {
      body.severity = form.severity
      body.affectsConclusion = form.affectsConclusion
    }
    if (form.type === 'abnormal') body.markAbnormal = mayMarkAbnormal.value && form.markAbnormal
    if (form.type === 'handling') {
      body.issueStatus = form.issueStatus
      if (form.issueId) body.issueId = form.issueId
    }
    const result = await api(`/api/projects/${props.project.id}/timeline`, {method: 'POST', body})
    Object.assign(form, {content: '', timestamp: '', issueId: '', affectsConclusion: false})
    if (form.type === 'start' || form.type === 'end') form.type = 'note'
    const batch = photos.value.map(({id, file, url}) => {
      if (url) URL.revokeObjectURL(url)
      return reactive({id, file, entryId: result.addedEntryId, compress: compress.value, progress: 0, state: 'queued', error: ''})
    })
    photos.value = []
    uploads.value.push(...batch)
    emit('changed', result)
    for (const job of batch) await runUpload(job)
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}

async function removeEntry(entry) {
  if (busy.value || !await confirmAction({
    title: '删除记录', message: `删除 ${dateLabel(entry.timestamp)} 的${timelineLabels[entry.type]}记录？`,
    confirmLabel: '删除记录', danger: true,
  })) return
  actionError.value = ''
  busy.value = true
  try {
    const result = await api(`/api/projects/${props.project.id}/timeline/${entry.id}`, {method: 'DELETE'})
    if (edit.value?.id === entry.id) edit.value = null
    uploads.value = uploads.value.filter(job => job.entryId !== entry.id)
    emit('changed', result)
  } catch (caught) {
    actionError.value = caught.message
  } finally {
    busy.value = false
  }
}

function openEdit(entry) {
  editError.value = ''
  edit.value = {id: entry.id, content: entry.content ?? '', timestamp: localInput(entry.timestamp), originalTime: entry.timestamp}
}

async function saveEdit() {
  if (busy.value) return
  editError.value = ''
  busy.value = true
  try {
    const timestamp = edit.value.timestamp === localInput(edit.value.originalTime)
      ? edit.value.originalTime : toTimestamp(edit.value.timestamp)
    const result = await api(`/api/projects/${props.project.id}/timeline/${edit.value.id}`, {
      method: 'PATCH', body: {timestamp, content: edit.value.content},
    })
    edit.value = null
    emit('changed', result)
  } catch (caught) {
    editError.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="project-timeline" aria-labelledby="timeline-heading">
    <div class="timeline-heading section-heading">
      <h2 id="timeline-heading">时间轴</h2>
      <button class="button" type="button" @click="reverse = !reverse">
        <ArrowDownUp :size="16" aria-hidden="true" /> {{ reverse ? '最新在前' : '最早在前' }}
      </button>
    </div>
    <form class="glass panel timeline-composer" @submit.prevent="submit">
      <div class="timeline-compose-type">
        <div class="timeline-chips" role="group" aria-label="记录类型">
          <button v-for="value in visibleTypes" :key="value" class="timeline-chip" type="button" :aria-pressed="form.type === value" @click="form.type = value">
            {{ timelineLabels[value] }}
          </button>
        </div>
        <label v-if="form.type === 'handling'" class="field">
          <span>关联问题</span>
          <select v-model="form.issueId">
            <option value="">新建问题</option>
            <option v-for="issue in project.issues" :key="issue.id" :value="String(issue.id)">
              {{ issue.phenomenon }}
            </option>
          </select>
        </label>
      </div>
      <div v-if="phrases.length" class="timeline-chips timeline-phrases" role="group" aria-label="常用语">
        <button v-for="(phrase, index) in phrases" :key="index" class="timeline-chip" type="button" @click="form.content = phrase; composer?.focus()">{{ phrase }}</button>
      </div>
      <textarea
        ref="composer"
        v-model="form.content"
        rows="3"
        maxlength="8000"
        aria-label="记录内容"
        :placeholder="form.type === 'abnormal' ? '描述异常现象…' : form.type === 'handling' ? '记录处理过程…' : '写一条试验记录…'"
      />
      <div v-if="isIssue" class="timeline-issue-options">
        <label v-if="!form.issueId || form.type === 'abnormal'" class="field">
          <span>严重程度</span>
          <select v-model="form.severity">
            <option v-for="(label, value) in severityLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label v-if="form.type === 'handling'" class="field">
          <span>处理状态</span>
          <select v-model="form.issueStatus">
            <option v-for="(label, value) in issueStatusLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label v-if="!form.issueId || form.type === 'abnormal'" class="timeline-checkbox">
          <input v-model="form.affectsConclusion" type="checkbox" /> 影响结论
        </label>
        <label v-if="form.type === 'abnormal' && mayMarkAbnormal" class="timeline-checkbox">
          <input v-model="form.markAbnormal" type="checkbox" /> 将试验标为有异常
        </label>
      </div>
      <details class="timeline-custom-time">
        <summary>指定时间（默认现在）</summary>
        <label class="field"><span>记录时间（北京时间）</span><input v-model="form.timestamp" type="datetime-local" /></label>
      </details>
      <div v-if="photos.length" class="timeline-pending-photos">
        <div v-for="photo in photos" :key="photo.id" class="timeline-pending-photo">
          <img v-if="photo.url" :src="photo.url" :alt="photo.file.name" />
          <span v-else>{{ photo.file.name }}</span>
          <button class="button icon-button" type="button" :aria-label="`移除照片 ${photo.file.name}`" @click="removePhoto(photo)">
            <X :size="16" aria-hidden="true" />
          </button>
        </div>
      </div>
      <label v-if="photos.length" class="timeline-checkbox">
        <input v-model="compress" type="checkbox" /> 压缩大图（长边 2560px）
      </label>
      <p v-if="error" class="danger timeline-error" role="alert">{{ error }}</p>
      <div class="timeline-compose-actions button-row">
        <input ref="galleryInput" type="file" :accept="photoAccept" multiple hidden @change="choosePhotos" />
        <input ref="cameraInput" type="file" accept="image/*" capture="environment" hidden @change="choosePhotos" />
        <button class="button" type="button" :disabled="busy" @click="cameraInput.click()"><Camera :size="17" aria-hidden="true" /> 拍照</button>
        <button class="button" type="button" :disabled="busy" @click="galleryInput.click()"><ImagePlus :size="17" aria-hidden="true" /> 选图</button>
        <button v-if="SpeechRecognition" class="button icon-button" type="button" :aria-pressed="speaking" :aria-label="speaking ? '停止语音输入' : '语音输入'" @click="speak"><Mic :size="17" aria-hidden="true" /></button>
        <button class="button primary timeline-send" type="submit" :disabled="busy || (!form.content.trim() && !photos.length)">
          <Send :size="17" aria-hidden="true" /> {{ busy ? '提交中…' : '发送记录' }}
        </button>
      </div>
    </form>

    <div v-if="uploads.length" class="glass panel timeline-uploads" aria-label="照片上传">
      <div v-for="job in uploads" :key="job.id" class="timeline-upload" :data-state="job.state">
        <span>{{ job.file.name }}</span>
        <template v-if="job.state === 'failed'">
          <p class="danger" role="alert">{{ job.error }}</p>
          <div class="button-row">
            <button class="button" type="button" @click="runUpload(job)">重试这张</button>
            <button class="button" type="button" @click="uploads = uploads.filter(item => item.id !== job.id)">移出队列</button>
          </div>
        </template>
        <progress v-else :value="job.progress" max="100" :aria-label="`上传 ${job.file.name}`" />
      </div>
    </div>
    <p v-if="actionError" class="danger timeline-error" role="alert">{{ actionError }}</p>

    <div v-if="entries.length && totalHours" class="glass panel timeline-progress" aria-label="试验进度轴">
      <div class="timeline-progress-head"><span>进度轴</span><span class="muted">总时长 {{ Math.round(totalHours) }}h · 节点按已运行时长定位</span></div>
      <div class="timeline-progress-track">
        <span v-for="entry in entries" :key="entry.id" class="timeline-progress-node" :data-type="entry.type" :style="nodeStyle(entry)" :title="`${elapsedLabel(entry)} ${timelineLabels[entry.type]}`"></span>
      </div>
      <div class="timeline-progress-scale"><span>0h</span><span>{{ Math.round(totalHours / 2) }}h</span><span>{{ Math.round(totalHours) }}h</span></div>
    </div>
    <ol v-if="entries.length" class="timeline-records">
      <li v-for="entry in entries" :key="entry.id" class="timeline-record" :data-type="entry.type">
        <article class="timeline-entry glass panel">
          <header class="timeline-entry-header">
            <h3>{{ timelineLabels[entry.type] }}</h3>
            <time :datetime="new Date(entry.timestamp).toISOString()">{{ dateLabel(entry.timestamp) }}</time>
            <span v-if="elapsedLabel(entry)" class="pill timeline-elapsed">{{ elapsedLabel(entry) }}</span>
            <span v-if="entry.editedAt" class="pill">已编辑</span>
            <button
              class="button icon-button timeline-edit-button"
              type="button"
              :aria-label="`编辑${timelineLabels[entry.type]}记录`"
              :disabled="busy"
              @click="openEdit(entry)"
            ><Pencil :size="15" aria-hidden="true" /></button>
            <button class="button icon-button danger" type="button" :disabled="busy" :aria-label="`删除${timelineLabels[entry.type]}记录`" @click="removeEntry(entry)"><Trash2 :size="15" aria-hidden="true" /></button>
          </header>
          <form v-if="edit?.id === entry.id" class="timeline-edit" @submit.prevent="saveEdit">
            <label class="field"><span>记录时间（北京时间）</span><input v-model="edit.timestamp" type="datetime-local" required /></label>
            <label class="field"><span>记录内容</span><textarea v-model="edit.content" rows="3" maxlength="8000" /></label>
            <p v-if="editError" class="danger timeline-error" role="alert">{{ editError }}</p>
            <div class="button-row">
              <button class="button" type="button" :disabled="busy" @click="edit = null">取消</button>
              <button class="button primary" type="submit" :disabled="busy">保存记录</button>
            </div>
          </form>
          <p v-else-if="entry.content" class="timeline-entry-content">{{ entry.content }}</p>
          <ProjectPhotos :photos="entry.photos ?? []" @open="emit('open-photo', $event)" />
        </article>
      </li>
    </ol>
    <div v-else class="glass panel empty timeline-empty"><List :size="27" aria-hidden="true" /><p>还没有时间轴记录。</p><button class="button" type="button" @click="composer?.focus()">记一条记录</button></div>
  </section>
</template>

<style scoped>
.project-timeline { min-width: 0; display: grid; gap: 14px; }
.timeline-heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.timeline-heading h2 { margin: 0; font-size: 1.25rem; font-weight: 700; }
.timeline-composer, .timeline-edit { display: grid; gap: 12px; }
.timeline-composer { padding: clamp(13px, 2vw, 20px); }
.timeline-compose-type, .timeline-issue-options { display: flex; align-items: end; gap: 12px; flex-wrap: wrap; }
.timeline-compose-type .field { min-width: min(100%, 125px); max-width: 100%; }
.timeline-compose-type select { max-width: 100%; }
.timeline-chips { display: flex; flex-wrap: wrap; gap: .35rem; align-items: center; }
.timeline-chip { padding: .4rem .65rem; min-height: 38px; color: var(--muted); border: 1px solid var(--line); background: var(--surface); border-radius: 999px; }
.timeline-chip:hover, .timeline-chip[aria-pressed="true"] { border-color: var(--accent); color: var(--text); background: var(--surface-hover); }
.timeline-phrases .timeline-chip { min-height: 36px; font-size: .81rem; overflow-wrap: anywhere; }
.timeline-issue-options .field { min-width: 100px; }
.timeline-checkbox { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; font-size: .87rem; }
.timeline-checkbox input { width: auto; min-height: 0; accent-color: var(--accent); }
.timeline-custom-time { color: var(--muted); font-size: .86rem; }
.timeline-custom-time summary { cursor: pointer; padding: 6px 0; }
.timeline-custom-time .field { width: min(100%, 280px); margin-top: 7px; }
.timeline-pending-photos { display: flex; gap: 8px; flex-wrap: wrap; }
.timeline-pending-photo { position: relative; width: 72px; height: 72px; }
.timeline-pending-photo img { width: 100%; height: 100%; object-fit: cover; border-radius: 9px; }
.timeline-pending-photo span { display: block; overflow: hidden; padding: 2.25rem .2rem .15rem; text-overflow: ellipsis; white-space: nowrap; text-align: center; font-size: .77rem; color: var(--muted); }
.timeline-pending-photo button { position: absolute; right: 0; top: 0; background: var(--surface); }
.timeline-compose-actions { display: flex; gap: 7px; flex-wrap: wrap; }
.timeline-compose-actions input[hidden] { display: none; }
.timeline-send { margin-left: auto; }
.timeline-error { margin: 0; }
.timeline-uploads { display: grid; gap: .7rem; }
.timeline-upload { display: grid; gap: .3rem; min-width: 0; overflow-wrap: anywhere; font-size: .87rem; }
.timeline-upload progress { width: 100%; accent-color: var(--accent); }
.timeline-upload p { margin: 0; }
.timeline-records { list-style: none; margin: 1px 0 0; padding: 0 0 0 22px; position: relative; display: grid; gap: 12px; }
.timeline-records::before { content: ''; position: absolute; inset: 21px auto 14px 4px; width: 1px; background: var(--line); }
.timeline-record { position: relative; min-width: 0; }
.timeline-record::before { content: ''; position: absolute; left: -21px; top: 20px; width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
.timeline-record[data-type="start"]::before, .timeline-record[data-type="inspection"]::before { background: var(--accent); }
.timeline-record[data-type="abnormal"]::before { background: var(--danger); }
.timeline-record[data-type="handling"]::before { background: var(--warning); }
.timeline-record[data-type="end"]::before { background: var(--success); }
.timeline-entry { padding: 12px 16px; }
.timeline-entry-header { display: flex; align-items: center; min-height: 36px; gap: 9px; flex-wrap: wrap; }
.timeline-entry-header h3 { font-size: .95rem; margin: 0; }
.timeline-entry-header time { color: var(--muted); font-size: .82rem; }
.timeline-edit-button { margin-left: auto; }
.timeline-entry-content { white-space: pre-wrap; overflow-wrap: anywhere; margin: 4px 0 0; }
.timeline-empty { margin: 0; flex-wrap: wrap; }
.timeline-progress { padding: 12px 16px; display: grid; gap: 8px; }
.timeline-progress-head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: .9rem; }
.timeline-progress-head .muted { font-size: .82rem; }
.timeline-progress-track { position: relative; height: 8px; border-radius: 999px; background: var(--line); }
.timeline-progress-node { position: absolute; top: 50%; width: 13px; height: 13px; border-radius: 50%; transform: translate(-50%, -50%); background: var(--muted); border: 2px solid var(--surface); }
.timeline-progress-node[data-type="start"], .timeline-progress-node[data-type="inspection"] { background: var(--accent); }
.timeline-progress-node[data-type="abnormal"] { background: var(--danger); }
.timeline-progress-node[data-type="handling"] { background: var(--warning); }
.timeline-progress-node[data-type="end"] { background: var(--success); }
.timeline-progress-scale { display: flex; justify-content: space-between; color: var(--muted); font-size: .78rem; font-variant-numeric: tabular-nums; }
.timeline-elapsed { color: var(--accent); border-color: var(--accent); font-variant-numeric: tabular-nums; }
.timeline-empty > svg { color: var(--accent); }
.timeline-edit { margin: 8px 0; }
@media (max-width: 400px) {
  .timeline-send { margin-left: 0; }
  .timeline-records { padding-left: 15px; }
  .timeline-record::before { left: -14px; }
}
</style>
