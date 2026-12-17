<script setup>
import {BookOpen, Box, Plus, ScanLine, Trash2} from 'lucide-vue-next'
import {reactive, ref, watch} from 'vue'
import {api, localInput, toTimestamp} from '../lib.js'
import {confirmAction} from '../confirm.js'
import {statusLabels} from './project-meta.js'
import ProjectBarcodeScan from './ProjectBarcodeScan.vue'
import ProjectDialog from './ProjectDialog.vue'
import ProjectSampleSearch from './ProjectSampleSearch.vue'

const props = defineProps({
  project: {type: Object, default: null},
  types: {type: Array, required: true},
  taskId: {type: Number, default: null},
  defaultSample: {type: Object, default: null},
})
const emit = defineEmits(['saved', 'cancel'])
const customType = Symbol('自定义试验类型')
let sampleKey = 0
function sampleRow(sample = {}) {
  return {key: ++sampleKey, model: sample.model ?? '', sn: sample.sn ?? ''}
}

const original = props.project ?? {}
const knownType = props.types.includes(original.type)
const form = reactive({
  name: original.name ?? '',
  type: knownType ? original.type : original.type ? customType : '',
  customName: original.type && !knownType ? original.type : '',
  condition: original.condition ?? '',
  plannedStart: localInput(original.plannedStart) || (props.project ? '' : localInput(Date.now())),
  plannedEnd: localInput(original.plannedEnd) || '',
  actualStart: localInput(original.actualStart) || '',
  actualEnd: localInput(original.actualEnd) || '',
  criterion: original.criterion ?? '',
  notes: original.notes ?? '',
  status: original.status ?? 'pending',
  inspectionIntervalHours: original.inspectionIntervalHours ?? '',
  samples: (original.samples ?? (props.defaultSample?.model && props.defaultSample?.sn ? [props.defaultSample] : [])).map(sampleRow),
})
const tasks = ref([])
const selectedTaskId = ref(props.taskId ?? original.taskId ?? '')
api('/api/projects/tasks').then(list => { tasks.value = list }).catch(() => {})
const busy = ref(false)
const error = ref('')
const dialog = ref('')
const templates = ref([])
const templateLoading = ref(false)
const dialogError = ref('')
const barcodeRow = ref(null)
const supportsScan = typeof window.BarcodeDetector === 'function' && Boolean(navigator.mediaDevices?.getUserMedia)
const durations = [24, 48, 96, 240]
const originalHours = (original.plannedEnd - original.plannedStart) / 3_600_000
const duration = ref(original.plannedStart != null && original.plannedEnd != null && durations.includes(originalHours) ? originalHours : 0)

function setDuration(hours) {
  duration.value = hours
  const start = toTimestamp(form.plannedStart)
  if (hours && Number.isFinite(start)) form.plannedEnd = localInput(start + hours * 3_600_000)
}
watch(() => form.plannedStart, () => setDuration(duration.value))

async function openTemplates() {
  dialog.value = 'templates'
  templateLoading.value = true
  dialogError.value = ''
  try {
    templates.value = await api('/api/projects/templates')
  } catch (caught) {
    dialogError.value = caught.message
  } finally {
    templateLoading.value = false
  }
}

function useTemplate(template) {
  const typeKnown = props.types.includes(template.type)
  Object.assign(form, {
    name: template.name, type: typeKnown ? template.type : customType,
    customName: typeKnown ? '' : template.type, condition: template.condition,
    criterion: template.criterion, inspectionIntervalHours: template.inspectionIntervalHours ?? '',
    samples: template.samples.map(sampleRow),
  })
  dialog.value = ''
}

async function removeTemplate(template) {
  if (!await confirmAction({
    title: '删除模板', message: `删除「${template.name}」？`, confirmLabel: '删除模板', danger: true,
  })) return
  dialogError.value = ''
  try {
    await api(`/api/projects/templates/${template.id}`, {method: 'DELETE'})
    templates.value = templates.value.filter(item => item.id !== template.id)
  } catch (caught) {
    dialogError.value = caught.message
  }
}

function addHistoricalSample(sample) {
  const blank = form.samples.find(row => !row.model.trim() && !row.sn.trim())
  if (blank) Object.assign(blank, {model: sample.model, sn: sample.sn})
  else form.samples.push(sampleRow(sample))
  dialog.value = ''
}

function openScanner(sample) {
  barcodeRow.value = sample
  dialog.value = 'scanner'
}

function receiveBarcode(code) {
  if (barcodeRow.value) barcodeRow.value.sn = code
  dialog.value = ''
}

async function submit() {
  error.value = ''
  busy.value = true
  try {
    // 未调整的实际时间保留原始毫秒值，避免编辑无关字段时覆盖自动时间戳。
    const date = (field) => form[field] === localInput(original[field]) && original[field] != null
      ? original[field]
      : form[field] ? toTimestamp(form[field]) : null
    const actualStart = form.status === 'pending' ? null : date('actualStart')
    const canSetEnd = ['completed', 'cancelled'].includes(form.status)
    const actualEnd = canSetEnd ? date('actualEnd') : null
    if (['running', 'abnormal', 'completed'].includes(form.status) && actualStart == null) {
      throw new Error('请填写实际开始时间。')
    }
    if (form.status === 'completed' && actualEnd == null) throw new Error('请填写实际结束时间。')

    const samples = form.samples.map(({model, sn}) => ({model: model.trim(), sn: sn.trim()}))
      .filter(({model, sn}) => model || sn)
    if (samples.some(({model, sn}) => !model || !sn)) throw new Error('请为每台样品填写型号和 SN。')

    const result = await api(`/api/projects${props.project ? `/${props.project.id}` : ''}`, {
      method: props.project ? 'PATCH' : 'POST',
      body: {
        name: form.name.trim(),
        type: form.type === customType ? form.customName.trim() : form.type,
        condition: form.condition.trim(),
        plannedStart: date('plannedStart'),
        plannedEnd: date('plannedEnd'),
        actualStart,
        actualEnd,
        criterion: form.criterion.trim(),
        notes: form.notes.trim(),
        status: form.status,
        inspectionIntervalHours: form.inspectionIntervalHours === '' ? null : Number(form.inspectionIntervalHours),
        taskId: selectedTaskId.value === '' ? null : Number(selectedTaskId.value),
        samples,
      },
    })
    emit('saved', result)
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="project-form" @submit.prevent="submit">
    <section class="glass panel project-form-panel" aria-labelledby="project-basic-heading">
      <div class="project-form-section-heading">
        <h2 id="project-basic-heading">基本信息</h2>
        <button v-if="!project" class="button" type="button" @click="openTemplates"><BookOpen :size="17" aria-hidden="true" /> 从模板创建</button>
      </div>
      <div class="form-grid project-form-grid">
        <label class="field">
          <span>项目名称</span>
          <input v-model="form.name" required maxlength="160" placeholder="例如 KH10 干热工作" />
        </label>
        <label class="field">
          <span>试验类型</span>
          <select v-model="form.type" required>
            <option value="" disabled>选择试验类型</option>
            <option v-for="type in types" :key="type" :value="type">{{ type }}</option>
            <option :value="customType">自定义类型…</option>
          </select>
        </label>
        <label class="field">
          <span>所属测试任务</span>
          <select v-model="selectedTaskId">
            <option value="">不归属（独立试验）</option>
            <option v-for="task in tasks" :key="task.id" :value="task.id">{{ task.name }}{{ task.model ? `（${task.model}）` : '' }}</option>
          </select>
        </label>
        <label v-if="form.type === customType" class="field span-all">
          <span>自定义类型名称</span>
          <input v-model="form.customName" required maxlength="60" placeholder="输入新的试验类型" />
        </label>
        <label class="field span-all">
          <span>试验条件</span>
          <textarea v-model="form.condition" rows="2" maxlength="4000" placeholder="例如 55℃ · 24 h" />
        </label>
      </div>
    </section>

    <section class="glass panel project-form-panel" aria-labelledby="project-samples-heading">
      <div class="project-form-section-heading">
        <h2 id="project-samples-heading">样品</h2>
        <div class="button-row">
          <button class="button" type="button" @click="dialog = 'samples'"><Box :size="17" aria-hidden="true" /> 从样品库添加</button>
          <button class="button" type="button" @click="form.samples.push(sampleRow())"><Plus :size="17" aria-hidden="true" /> 添加样品</button>
        </div>
      </div>
      <div v-for="(sample, index) in form.samples" :key="sample.key" class="sample-form-row">
        <label class="field">
          <span>样品 {{ index + 1 }} 型号</span>
          <input v-model="sample.model" maxlength="100" placeholder="型号" />
        </label>
        <label class="field">
          <span>SN</span>
          <input v-model="sample.sn" :aria-label="`样品 ${index + 1} SN`" maxlength="100" placeholder="序列号" />
        </label>
        <div class="sample-form-actions">
          <button v-if="supportsScan" class="button icon-button" type="button" :aria-label="`扫码录入样品 ${index + 1} SN`" title="扫码录入 SN" @click="openScanner(sample)"><ScanLine :size="18" aria-hidden="true" /></button>
          <button class="button icon-button" type="button" :aria-label="`移除样品 ${index + 1}`" @click="form.samples.splice(index, 1)"><Trash2 :size="17" aria-hidden="true" /></button>
        </div>
      </div>
      <p v-if="!form.samples.length" class="muted project-form-note">可添加多台样品并分别记录型号和 SN。</p>
    </section>

    <section class="glass panel project-form-panel" aria-labelledby="project-schedule-heading">
      <div class="project-form-section-heading">
        <h2 id="project-schedule-heading">排期与巡检</h2>
        <span class="muted project-form-note">北京时间</span>
      </div>
      <div class="form-grid project-form-grid">
        <label class="field">
          <span>计划开始时间</span>
          <input v-model="form.plannedStart" type="datetime-local" />
        </label>
        <label class="field">
          <span>计划结束时间</span>
          <input v-model="form.plannedEnd" :min="form.plannedStart || undefined" type="datetime-local" @input="duration = 0" />
        </label>
        <div class="duration-chips span-all" role="group" aria-label="试验时长">
          <span class="muted">试验时长</span>
          <button v-for="hours in durations" :key="hours" class="button" type="button" :aria-pressed="duration === hours" @click="setDuration(hours)">{{ hours }}h</button>
          <button class="button" type="button" :aria-pressed="duration === 0" @click="setDuration(0)">自定义</button>
          <small v-if="duration && !form.plannedStart" class="muted">填写计划开始时间后自动计算结束时间。</small>
        </div>
        <label v-if="project" class="field">
          <span>实际开始时间</span>
          <input v-model="form.actualStart" :disabled="form.status === 'pending'" type="datetime-local" />
        </label>
        <label v-if="project" class="field">
          <span>实际结束时间</span>
          <input
            v-model="form.actualEnd"
            :disabled="!['completed', 'cancelled'].includes(form.status)"
            :min="form.actualStart || undefined"
            type="datetime-local"
          />
        </label>
        <label class="field">
          <span>巡检间隔（小时）</span>
          <input v-model="form.inspectionIntervalHours" type="number" min="0" step="any" placeholder="使用默认巡检间隔" />
          <small>留空采用设置页默认值，填 0 关闭本项目的巡检提醒。</small>
        </label>
        <label v-if="project" class="field">
          <span>试验状态</span>
          <select v-model="form.status">
            <option v-for="(label, status) in statusLabels" :key="status" :value="status">{{ label }}</option>
          </select>
        </label>
      </div>
    </section>

    <section class="glass panel project-form-panel" aria-labelledby="project-notes-heading">
      <h2 id="project-notes-heading">判定与备注</h2>
      <div class="form-grid project-form-grid">
        <label class="field">
          <span>判定依据</span>
          <textarea v-model="form.criterion" rows="3" maxlength="8000" />
        </label>
        <label class="field">
          <span>备注</span>
          <textarea v-model="form.notes" rows="3" maxlength="8000" />
        </label>
      </div>
    </section>

    <p v-if="error" role="alert" class="danger project-form-error">{{ error }}</p>
    <div class="button-row project-form-actions">
      <button class="button" type="button" :disabled="busy" @click="emit('cancel')">取消</button>
      <button class="button primary" type="submit" :disabled="busy">{{ busy ? '正在保存…' : project ? '保存更改' : '创建试验' }}</button>
    </div>
  </form>
  <ProjectDialog v-if="dialog === 'templates'" title="从模板创建" @close="dialog = ''">
    <p v-if="templateLoading" role="status" class="muted">正在读取模板…</p>
    <div v-else-if="dialogError" class="button-row"><p class="danger" role="alert">{{ dialogError }}</p><button class="button" type="button" @click="openTemplates">重试</button></div>
    <ul v-else-if="templates.length" class="project-templates">
      <li v-for="template in templates" :key="template.id">
        <div><strong>{{ template.name }}</strong><span>{{ template.type }} · {{ template.samples.length }} 台样品</span></div>
        <div class="button-row"><button type="button" class="button" @click="useTemplate(template)">使用</button><button type="button" class="button icon-button danger" :aria-label="`删除模板 ${template.name}`" @click="removeTemplate(template)"><Trash2 :size="17" aria-hidden="true" /></button></div>
      </li>
    </ul>
    <div v-else class="empty template-empty"><BookOpen :size="26" aria-hidden="true" /><p>暂无模板，可在项目详情保存模板。</p><a class="button" href="#/projects">查看项目</a></div>
  </ProjectDialog>
  <ProjectDialog v-if="dialog === 'samples'" title="从样品库添加" @close="dialog = ''">
    <ProjectSampleSearch action-label="添加" @select="addHistoricalSample">
      <template #empty-action><button type="button" class="button" @click="dialog = ''; form.samples.push(sampleRow())">手动添加</button></template>
    </ProjectSampleSearch>
  </ProjectDialog>
  <ProjectDialog v-if="dialog === 'scanner'" title="扫码录入 SN" @close="dialog = ''"><ProjectBarcodeScan @scanned="receiveBarcode" /></ProjectDialog>
</template>

<style scoped>
.project-form { display: grid; gap: 15px; max-width: 900px; }
.project-form-panel { padding: clamp(17px, 3vw, 24px); min-width: 0; }
.project-form-panel h2 { font-size: 1.25rem; font-weight: 700; margin: 0 0 16px; }
.project-form-section-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin: -3px 0 12px; }
.project-form-section-heading h2 { margin: 0; }
.project-form-note { margin: 0; font-size: .86rem; }
.project-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px; }
.project-form-grid .span-all { grid-column: 1 / -1; }
.project-form-grid .field { min-width: 0; }
.sample-form-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 10px; align-items: end; margin-top: 12px; }
.sample-form-row .icon-button { margin-bottom: 0; }
.sample-form-actions { display: flex; flex-wrap: wrap; }
.duration-chips { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; font-size: .87rem; }
.duration-chips .button { min-height: 38px; border-radius: 999px; }
.duration-chips [aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
.project-templates { display: grid; padding: 0; margin: 0; list-style: none; }
.project-templates li { display: flex; justify-content: space-between; align-items: center; gap: .6rem; padding: .6rem 0; border-top: 1px solid var(--line); }
.project-templates li > div:first-child { display: grid; min-width: 0; overflow-wrap: anywhere; }
.project-templates li > .button-row { flex: none; }
.project-templates span { color: var(--muted); font-size: .87rem; }
.template-empty { flex-wrap: wrap; padding-inline: 0; }
.template-empty > svg { color: var(--accent); }
.project-form-actions { justify-content: flex-end; padding-bottom: 15px; }
.project-form-error { margin: 0; text-align: right; }
@media (max-width: 620px) { .project-form-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
