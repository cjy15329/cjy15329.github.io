<script setup>
import {ClipboardList, Pencil, Plus} from 'lucide-vue-next'
import {ref} from 'vue'
import {api} from '../lib.js'
import {issueStatusLabels, severityLabels} from './project-meta.js'
import ProjectPhotos from './ProjectPhotos.vue'

const props = defineProps({project: {type: Object, required: true}})
const emit = defineEmits(['changed', 'handle', 'open-photo', 'record-abnormal'])
const edit = ref(null)
const busy = ref(false)
const error = ref('')

function openEdit(issue) {
  error.value = ''
  const {id, phenomenon, handling, severity, status, affectsConclusion} = issue
  edit.value = {id, phenomenon, handling, severity, status, affectsConclusion: Boolean(affectsConclusion)}
}

async function submit() {
  const {id, ...body} = edit.value
  error.value = ''
  busy.value = true
  try {
    const result = await api(`/api/projects/${props.project.id}/issues/${id}`, {method: 'PATCH', body})
    edit.value = null
    emit('changed', result)
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="project-issues" aria-labelledby="issues-heading">
    <div class="section-heading issues-heading">
      <h2 id="issues-heading">问题清单</h2>
    </div>
    <div v-if="!project.issues?.length" class="glass panel empty issues-empty">
      <ClipboardList :size="29" aria-hidden="true" />
      <p>暂无问题记录。</p>
      <button class="button" type="button" @click="emit('record-abnormal')">记录异常</button>
    </div>
    <article v-for="issue in project.issues" :key="issue.id" class="glass panel issue-card">
      <div class="issue-card-header">
        <span class="issue-severity" :data-severity="issue.severity">{{ severityLabels[issue.severity] }}</span>
        <span class="issue-state" :data-state="issue.status">{{ issueStatusLabels[issue.status] }}</span>
        <span class="issue-impact" :class="{'issue-impact--yes': issue.affectsConclusion}">
          {{ issue.affectsConclusion ? '影响结论' : '不影响结论' }}
        </span>
        <button class="button icon-button issue-edit-button" type="button" aria-label="编辑问题" :disabled="busy" @click="openEdit(issue)">
          <Pencil :size="15" aria-hidden="true" />
        </button>
      </div>
      <form v-if="edit?.id === issue.id" class="issue-edit" @submit.prevent="submit">
        <label class="field">
          <span>异常现象</span>
          <textarea v-model="edit.phenomenon" rows="3" maxlength="8000" required />
        </label>
        <label class="field">
          <span>处理过程</span>
          <textarea v-model="edit.handling" rows="3" maxlength="32000" />
        </label>
        <div class="issue-edit-fields">
          <label class="field">
            <span>严重程度</span>
            <select v-model="edit.severity">
              <option v-for="(label, value) in severityLabels" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <label class="field">
            <span>处理状态</span>
            <select v-model="edit.status">
              <option v-for="(label, value) in issueStatusLabels" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <label class="issue-checkbox"><input v-model="edit.affectsConclusion" type="checkbox" /> 影响结论</label>
        </div>
        <p v-if="error" class="danger" role="alert">{{ error }}</p>
        <div class="button-row">
          <button class="button" type="button" :disabled="busy" @click="edit = null">取消</button>
          <button class="button primary" type="submit" :disabled="busy">{{ busy ? '保存中…' : '保存问题' }}</button>
        </div>
      </form>
      <dl v-else class="issue-content">
        <div><dt>异常现象</dt><dd>{{ issue.phenomenon || '—' }}</dd></div>
        <div><dt>处理过程</dt><dd>{{ issue.handling || '待补充' }}</dd></div>
      </dl>
      <ProjectPhotos :photos="issue.photos ?? []" @open="emit('open-photo', $event)" />
      <button v-if="edit?.id !== issue.id" class="button issue-history-button" type="button" @click="emit('handle', issue.id)">
        <Plus :size="16" aria-hidden="true" /> 记录处理
      </button>
    </article>
  </section>
</template>

<style scoped>
.project-issues { display: grid; gap: 13px; }
.issues-heading h2 { margin: 0; font-size: 1.25rem; font-weight: 700; }
.issue-card { padding: 18px; min-width: 0; }
.issue-card-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.issue-card-header span { font-size: .85rem; }
.issue-edit-button { margin: -4px -5px -4px auto; }
.issue-severity { display: flex; align-items: center; gap: 6px; color: var(--danger); }
.issue-severity::before { content: ''; background: currentColor; width: 7px; height: 7px; border-radius: 50%; }
.issue-severity[data-severity="concern"] { color: var(--warning); }
.issue-state, .issue-impact { color: var(--muted); }
.issue-state[data-state="closed"] { color: var(--success); }
.issue-state[data-state="working"] { color: var(--accent); }
.issue-impact--yes { color: var(--danger); }
.issue-content { display: grid; gap: 10px; margin: 12px 0 0; }
.issue-content dt { font-size: .83rem; color: var(--muted); }
.issue-content dd { margin: 3px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.issue-history-button { margin-top: 13px; }
.issue-edit { display: grid; gap: 12px; margin-top: 11px; }
.issue-edit p { margin: 0; }
.issue-edit-fields { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; }
.issue-checkbox { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; font-size: .9rem; }
.issue-checkbox input { width: auto; min-height: 0; accent-color: var(--accent); }
.issues-empty { display: grid; justify-items: center; gap: 8px; padding: 33px 15px; text-align: center; }
.issues-empty > svg { color: var(--accent); }
.issues-empty h3, .issues-empty p { margin: 0; }
.issues-empty p { color: var(--muted); }
</style>
