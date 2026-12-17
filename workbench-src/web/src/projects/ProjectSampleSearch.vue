<script setup>
import {Box, Search} from 'lucide-vue-next'
import {onBeforeUnmount, ref, watch} from 'vue'
import {api} from '../lib.js'

defineProps({actionLabel: {type: String, default: '查看历史'}})
const emit = defineEmits(['select'])
const query = ref('')
const rows = ref([])
const error = ref('')
const loading = ref(true)
let timer
let sequence = 0

async function load() {
  const request = ++sequence
  loading.value = true
  error.value = ''
  try {
    const result = await api('/api/projects/sample-library?q=' + encodeURIComponent(query.value.trim()))
    if (request === sequence) rows.value = result
  } catch (caught) {
    if (request === sequence) error.value = caught.message
  } finally {
    if (request === sequence) loading.value = false
  }
}

watch(query, () => {
  sequence += 1
  clearTimeout(timer)
  loading.value = true
  timer = setTimeout(load, 200)
})
onBeforeUnmount(() => { clearTimeout(timer); sequence += 1 })
load()
</script>

<template>
  <div class="sample-search">
    <label class="field sample-query"><span>搜索型号或 SN</span><input v-model="query" type="search" placeholder="输入型号或序列号" maxlength="100" /></label>
    <p v-if="loading" role="status" class="muted">正在搜索样品…</p>
    <div v-else-if="error" class="button-row"><p class="danger" role="alert">{{ error }}</p><button class="button" type="button" @click="load">重试</button></div>
    <ul v-else-if="rows.length" class="sample-results">
      <li v-for="sample in rows" :key="sample.id">
        <div><strong>{{ sample.model }}</strong><span>{{ sample.sn }} · {{ sample.projectCount }} 项试验</span></div>
        <button class="button" type="button" :aria-label="`${actionLabel} ${sample.model} ${sample.sn}`" @click="emit('select', sample)">{{ actionLabel }}</button>
      </li>
    </ul>
    <div v-else class="empty sample-empty">
      <Search v-if="query" :size="26" aria-hidden="true" /><Box v-else :size="26" aria-hidden="true" />
      <p>{{ query ? '没有匹配的历史样品。' : '添加试验样品后，它会自动出现在样品库。' }}</p>
      <button v-if="query" class="button" type="button" @click="query = ''">清空筛选</button>
      <slot v-else name="empty-action"><a href="#/projects/new" class="button">新建试验</a></slot>
    </div>
  </div>
</template>

<style scoped>
.sample-search p { margin: 0; }
.sample-query { margin-bottom: .8rem; }
.sample-results { display: grid; gap: 0; list-style: none; margin: 0; padding: 0; }
.sample-results li { display: flex; align-items: center; justify-content: space-between; gap: .65rem; padding: .65rem 0; border-top: 1px solid var(--line); }
.sample-results li > div { display: grid; min-width: 0; gap: .2rem; overflow-wrap: anywhere; }
.sample-results li > button { flex: none; }
.sample-results span { color: var(--muted); font-size: .87rem; }
.sample-empty { flex-wrap: wrap; padding-inline: 0; }
.sample-empty > svg { color: var(--accent); }
</style>
