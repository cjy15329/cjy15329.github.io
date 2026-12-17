<script setup>
import { onMounted, ref } from 'vue';
import { Pencil, Plus, Rss, Trash2 } from 'lucide-vue-next';
import { confirmAction } from '../confirm.js';
import { api, newsLabels } from '../lib.js';

const sources = ref([]);
const draft = ref(null);
const error = ref('');
const testing = ref('');
const results = ref({});
const saving = ref(false);
const loading = ref(true);
const collection = '/api/news/sources';
const sourcePath = source => `${collection}/${encodeURIComponent(source.id)}`;

async function load() {
  try { sources.value = await api(collection); }
  catch (failure) { error.value = failure.message; }
  finally { loading.value = false; }
}
function edit(source) {
  error.value = '';
  delete results.value.draft;
  draft.value = source ? { ...source } : { name: '', url: '', format: 'rss', category: 'china', enabled: true };
}
async function save() {
  if (saving.value) return;
  const current = draft.value;
  saving.value = true;
  error.value = '';
  try {
    const updated = await api(current.id ? sourcePath(current) : collection, {
      method: current.id ? 'PATCH' : 'POST', body: current,
    });
    if (current.id) sources.value = sources.value.map(source => source.id === updated.id ? updated : source);
    else sources.value.push(updated);
    draft.value = null;
  } catch (failure) { error.value = failure.message; }
  finally { saving.value = false; }
}
async function toggle(source) {
  saving.value = true;
  error.value = '';
  try {
    const updated = await api(sourcePath(source), { method: 'PATCH', body: { enabled: source.enabled === false } });
    sources.value = sources.value.map(item => item.id === updated.id ? updated : item);
  } catch (failure) { error.value = failure.message; }
  finally { saving.value = false; }
}
async function remove(source) {
  if (!await confirmAction({ title: '删除资讯源', message: `移除「${source.name}」的订阅？已有资讯会保留。`, confirmLabel: '删除资讯源', danger: true })) return;
  saving.value = true;
  error.value = '';
  try {
    await api(sourcePath(source), { method: 'DELETE' });
    sources.value = sources.value.filter(item => item.id !== source.id);
    if (draft.value?.id === source.id) draft.value = null;
  } catch (failure) { error.value = failure.message; }
  finally { saving.value = false; }
}
async function test(source, id) {
  testing.value = id;
  delete results.value[id];
  try {
    results.value[id] = await api(`${collection}/test`, { method: 'POST', body: source });
  } catch (failure) { results.value[id] = { ok: false, error: failure.message }; }
  finally { testing.value = ''; }
}
function resultLabel(result) {
  if (!result.ok) return `拉取失败 · ${result.error}`;
  return result.sample ? `读取到 ${result.count} 条 · ${result.sample}` : '拉取成功，源中暂无条目';
}
onMounted(load);
</script>

<template>
  <section class="glass panel stack" id="news-sources" aria-labelledby="news-sources-title">
    <div class="source-heading">
      <h2 id="news-sources-title">资讯源</h2>
      <button v-if="!draft && sources.length" class="button" type="button" :disabled="saving" @click="edit()"><Plus :size="16" />添加资讯源</button>
    </div>
    <p v-if="loading" role="status" class="muted">正在读取资讯源…</p>
    <p v-if="error" role="alert" class="field-error">{{ error }}</p>
    <div v-else-if="!loading && !sources.length && !draft" class="empty"><Rss :size="23" /><div><p>还没有资讯源。</p><button class="button" type="button" @click="edit()">添加资讯源</button></div></div>
    <ul v-if="sources.length" class="source-list">
      <li v-for="source in sources" :key="source.id" class="source-row">
        <div class="source-info"><strong>{{ source.name }}</strong><span class="muted">{{ newsLabels[source.category] }} · {{ source.format?.toUpperCase() }} · {{ source.enabled === false ? '已停用' : '已启用' }}</span><span class="muted source-url">{{ source.url }}</span></div>
        <div class="button-row">
          <button class="button" type="button" :disabled="Boolean(testing)" @click="test(source, source.id)">{{ testing === source.id ? '测试中…' : '测试拉取' }}</button>
          <button class="button" type="button" :disabled="saving" @click="toggle(source)">{{ source.enabled === false ? '启用' : '停用' }}</button>
          <button class="icon-button" type="button" :disabled="saving" :aria-label="`编辑 ${source.name}`" @click="edit(source)"><Pencil :size="16" /></button>
          <button class="icon-button danger" type="button" :disabled="saving" :aria-label="`删除 ${source.name}`" @click="remove(source)"><Trash2 :size="16" /></button>
        </div>
        <p v-if="results[source.id]" class="source-result" :class="results[source.id].ok ? 'muted' : 'field-error'" role="status">{{ resultLabel(results[source.id]) }}</p>
      </li>
    </ul>
    <form v-if="draft" class="form-grid source-form" @submit.prevent="save">
      <h3 class="span-all">{{ draft.id ? '编辑资讯源' : '新增资讯源' }}</h3>
      <label class="field">名称<input v-model.trim="draft.name" required maxlength="100"></label>
      <label class="field">分类<select v-model="draft.category"><option v-for="(label, key) in newsLabels" :key="key" :value="key">{{ label }}</option></select></label>
      <label class="field">地址<input v-model.trim="draft.url" type="url" required maxlength="2048" placeholder="https://"></label>
      <label class="field">格式<select v-model="draft.format"><option value="rss">RSS / Atom</option><option value="json">JSON</option></select></label>
      <button class="primary" :disabled="saving">保存资讯源</button>
      <div class="button-row"><button class="button" type="button" :disabled="Boolean(testing) || !draft.name || !draft.url" @click="test(draft, 'draft')">{{ testing === 'draft' ? '测试中…' : '测试拉取' }}</button><button class="button" type="button" :disabled="saving" @click="draft = null">取消</button></div>
      <p v-if="results.draft" class="span-all" :class="results.draft.ok ? 'muted' : 'field-error'" role="status">{{ resultLabel(results.draft) }}</p>
    </form>
  </section>
</template>

<style scoped>
.source-heading, .source-row { display: flex; justify-content: space-between; align-items: center; gap: .65rem 1rem; flex-wrap: wrap; }
.source-heading h2 { margin: 0; }
.source-list { list-style: none; padding: 0; margin: 0; }
.source-row { padding: .9rem 0; border-block-end: 1px solid var(--line, #8883); }
.source-info { display: grid; gap: .2rem; flex: 1 1 16rem; min-width: 0; }
.source-url { font-size: .85rem; overflow-wrap: anywhere; }
.source-form { padding-block-start: .65rem; }
.source-result { flex-basis: 100%; }
</style>
