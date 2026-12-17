<script setup>
import {ArrowLeft, FlaskConical} from 'lucide-vue-next'
import {ref} from 'vue'
import {api, dateLabel} from '../lib.js'
import {statusLabels} from './project-meta.js'
import ProjectSampleSearch from './ProjectSampleSearch.vue'

const history = ref(null)
const selected = ref(null)
const loading = ref(false)
const error = ref('')

async function show(sample) {
  selected.value = sample
  history.value = null
  error.value = ''
  loading.value = true
  try {
    const result = await api(`/api/projects/sample-library/${sample.id}`)
    if (selected.value?.id === sample.id) history.value = result
  } catch (caught) {
    if (selected.value?.id === sample.id) error.value = caught.message
  } finally {
    if (selected.value?.id === sample.id) loading.value = false
  }
}
</script>

<template>
  <section class="sample-library">
    <div class="page-heading sample-library-heading">
      <a class="button" href="#/projects"><ArrowLeft :size="17" aria-hidden="true" />试验项目</a>
      <h1>样品库</h1>
    </div>
    <div class="sample-library-grid">
      <section class="glass panel"><h2>历史样品</h2><ProjectSampleSearch @select="show" /></section>
      <section class="glass panel">
        <h2>试验历史</h2>
        <p v-if="loading" role="status" class="muted">正在读取试验历史…</p>
        <div v-else-if="error" class="button-row"><p class="danger" role="alert">{{ error }}</p><button class="button" type="button" @click="show(selected)">重试</button></div>
        <template v-else-if="history">
          <p class="sample-library-meta"><strong>{{ history.model }}</strong> {{ history.sn }}</p>
          <ul v-if="history.projects.length" class="sample-projects">
            <li v-for="project in history.projects" :key="project.id">
              <a :href="`#/projects/${project.id}`">{{ project.name }}</a>
              <small>{{ statusLabels[project.status] }} · {{ dateLabel(project.actualStart ?? project.plannedStart ?? project.createdAt) }}</small>
            </li>
          </ul>
          <div v-else class="empty"><FlaskConical :size="24" aria-hidden="true" /><p>这个样品暂无关联试验。</p><a class="button" href="#/projects/new">新建试验</a></div>
        </template>
        <p v-else class="muted">选择样品可查看关联的试验。</p>
      </section>
    </div>
  </section>
</template>

<style scoped>
.sample-library-heading h1 { margin: .5rem 0 1rem; }
.sample-library-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 15px; align-items: start; }
.sample-library-grid h2 { margin: 0 0 .7rem; font-size: 1.25rem; font-weight: 700; }
.sample-library-meta { overflow-wrap: anywhere; color: var(--muted); }
.sample-library-meta strong { color: var(--text); }
.sample-projects { display: grid; gap: 0; padding: 0; margin: 0; list-style: none; }
.sample-projects li { display: grid; padding: .65rem 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.sample-projects a { color: var(--accent); text-decoration: underline; }
.sample-projects small { color: var(--muted); }
.sample-library-grid .empty { flex-wrap: wrap; padding-inline: 0; }
@media (max-width: 670px) { .sample-library-grid { grid-template-columns: minmax(0,1fr); } }
</style>
