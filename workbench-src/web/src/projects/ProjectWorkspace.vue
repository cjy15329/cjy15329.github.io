<script setup>
import {ArrowLeft} from 'lucide-vue-next'
import {onMounted, ref, watch} from 'vue'
import {api} from '../lib.js'
import ProjectDetail from './ProjectDetail.vue'
import ProjectForm from './ProjectForm.vue'
import ProjectList from './ProjectList.vue'
import ProjectSampleLibrary from './ProjectSampleLibrary.vue'
import TaskDetail from './TaskDetail.vue'
import TaskForm from './TaskForm.vue'

const props = defineProps({
  projectId: {type: String, default: ''},
  settings: {type: Object, default: null},
  initialInspection: Boolean,
  initialRecord: Boolean,
})
const emit = defineEmits(['changed'])
const projects = ref([])
const tasks = ref([])
const task = ref(null)
const editingTask = ref(false)
const addingChild = ref(false)
const project = ref(null)
const types = ref([])
const loading = ref(true)
const editing = ref(false)
const error = ref('')
const storedSettings = ref({})
let loadVersion = 0

onMounted(async () => {
  if (!props.settings && props.projectId && !['new', 'samples', 'task-new'].includes(props.projectId) && !props.projectId.startsWith('task-')) {
    storedSettings.value = await api('/api/settings').catch(() => ({}))
  }
})

async function load() {
  const version = ++loadVersion
  const id = props.projectId
  error.value = ''
  loading.value = true
  editing.value = false
  editingTask.value = false
  addingChild.value = false
  project.value = null
  task.value = null
  try {
    if (id === 'samples' || id === 'task-new') return
    const taskId = id?.startsWith('task-') ? id.slice(5) : null
    // 编辑入口与新建页共用同一份类型列表。
    const requests = taskId
      ? Promise.all([api(`/api/projects/tasks/${encodeURIComponent(taskId)}`), api('/api/projects/types')])
      : id && id !== 'new'
        ? Promise.all([api(`/api/projects/${encodeURIComponent(id)}`), api('/api/projects/types')])
        : id === 'new' ? api('/api/projects/types')
          : Promise.all([api('/api/projects'), api('/api/projects/tasks')])
    const result = await requests
    if (version !== loadVersion) return
    if (!id) [projects.value, tasks.value] = result
    else if (id === 'new') types.value = result
    else if (taskId) [task.value, types.value] = result
    else [project.value, types.value] = result
  } catch (caught) {
    if (version === loadVersion) error.value = caught.message
  } finally {
    if (version === loadVersion) loading.value = false
  }
}
watch(() => props.projectId, load, {immediate: true})

function cancelForm() {
  if (props.projectId === 'new') window.location.hash = '#/projects'
  else editing.value = false
}

function updateProject(result) {
  project.value = result
  if (result.type && !types.value.includes(result.type)) types.value = [...types.value, result.type]
  emit('changed')
}

function saved(result) {
  updateProject(result)
  editing.value = false
  if (props.projectId === 'new') window.location.hash = `#/projects/${result.id}`
}

function deleted() {
  emit('changed')
  window.location.hash = '#/projects'
}

function taskSaved(result) {
  emit('changed')
  editingTask.value = false
  if (props.projectId === 'task-new') window.location.hash = `#/projects/task-${result.id}`
  else task.value = result
}

function childSaved() {
  emit('changed')
  addingChild.value = false
  load()
}
</script>

<template>
  <div class="project-workspace">
    <p v-if="loading" class="muted" role="status">正在加载试验项目…</p>
    <div v-else-if="error" class="glass panel project-load-error">
      <p class="danger" role="alert">{{ error }}</p>
      <div class="button-row">
        <a v-if="projectId" href="#/projects" class="button">返回试验项目</a>
        <button class="button" type="button" @click="load">重试</button>
      </div>
    </div>
    <ProjectList v-else-if="!projectId" :projects="projects" :tasks="tasks" />
    <ProjectSampleLibrary v-else-if="projectId === 'samples'" />
    <template v-else-if="projectId === 'task-new' || editingTask">
      <div class="page-heading project-form-heading">
        <button v-if="editingTask" class="project-form-back" type="button" @click="editingTask = false"><ArrowLeft :size="17" aria-hidden="true" /> 返回任务详情</button>
        <a v-else class="project-form-back" href="#/projects"><ArrowLeft :size="17" aria-hidden="true" /> 测试任务</a>
        <h1>{{ editingTask ? '编辑任务' : '新建测试任务' }}</h1>
      </div>
      <TaskForm :task="editingTask ? task : null" @cancel="editingTask ? editingTask = false : cancelForm()" @saved="taskSaved" />
    </template>
    <template v-else-if="addingChild && task">
      <div class="page-heading project-form-heading">
        <button class="project-form-back" type="button" @click="addingChild = false"><ArrowLeft :size="17" aria-hidden="true" /> 返回任务详情</button>
        <h1>添加具体测试</h1>
      </div>
      <ProjectForm :types="types" :task-id="task.id" :default-sample="{model: task.model, sn: task.sn}" @cancel="addingChild = false" @saved="childSaved" />
    </template>
    <TaskDetail
      v-else-if="task" :task="task"
      @edit="editingTask = true" @add-child="addingChild = true"
      @changed="load" @deleted="deleted"
    />
    <template v-else-if="projectId === 'new' || editing">
      <div class="page-heading project-form-heading">
        <button v-if="editing" class="project-form-back" type="button" @click="cancelForm"><ArrowLeft :size="17" aria-hidden="true" /> 返回项目详情</button>
        <a v-else class="project-form-back" href="#/projects"><ArrowLeft :size="17" aria-hidden="true" /> 试验项目</a>
        <h1>{{ editing ? '编辑试验' : '新建试验' }}</h1>
      </div>
      <ProjectForm :project="editing ? project : null" :types="types" @cancel="cancelForm" @saved="saved" />
    </template>
    <ProjectDetail
      v-else-if="project" :project="project" :settings="settings ?? storedSettings"
      :initial-inspection="initialInspection" :initial-record="initialRecord"
      @edit="editing = true" @changed="updateProject" @deleted="deleted"
    />
  </div>
</template>

<style scoped>
.project-workspace { min-width: 0; }
.project-load-error { padding: 20px; }
.project-load-error p { margin: 0 0 13px; }
.project-form-heading { margin-bottom: 17px; }
.project-form-heading h1 { margin: 6px 0 0; }
.project-form-back { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding: 0; border: 0; background: transparent; color: var(--muted); text-decoration: none; cursor: pointer; }
.project-form-back:hover { color: var(--text); }
</style>
