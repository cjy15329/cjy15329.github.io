<script setup>
import { nextTick, ref, watch } from 'vue';
import { Bell, Check, CheckCheck, ClipboardList, ExternalLink, FlaskConical, MessageSquareText, Trash2, TriangleAlert } from 'lucide-vue-next';
import { api, dateLabel, notificationLabels } from './lib.js';
import { confirmAction } from './confirm.js';

const props = defineProps({ version: Number, selectedId: String });
const icons = { test: FlaskConical, abnormal:TriangleAlert, todo: ClipboardList, agent: MessageSquareText, system: Bell };
const category = ref('');
const result = ref({ items: [], unread: 0, nextBefore: null });
const loading = ref(true);
const error = ref('');
let request = 0;
let lastSelected = '';
async function load(more = false) {
  const current = ++request;
  const query = new URLSearchParams();
  if (category.value) query.set('category', category.value);
  if (more && result.value.nextBefore) query.set('before', result.value.nextBefore);
  error.value = '';
  try {
    const data = await api('/api/notifications?' + query);
    if (props.selectedId && !category.value && !data.items.some(item => String(item.id) === props.selectedId)) {
      const focused = await api('/api/notifications/' + encodeURIComponent(props.selectedId)).catch(() => null);
      if (focused) data.items.unshift(focused);
    }
    if (current !== request) return;
    if (more) data.items = [...new Map([...result.value.items, ...data.items].map(item => [item.id,item])).values()];
    result.value = data;
    loading.value = false;
    if (props.selectedId && lastSelected !== props.selectedId) {
      lastSelected = props.selectedId;
      await nextTick();
      document.getElementById('notice-' + props.selectedId)?.scrollIntoView({block:'nearest'});
    }
  } catch (failure) { if (current === request) error.value = failure.message; }
  finally { if (current === request) loading.value = false; }
}
async function read(item) {
  try {
    await api(item ? `/api/notifications/${item.id}/read` : '/api/notifications/read-all', { method: 'PATCH' });
    await load();
  } catch (failure) { error.value = failure.message; }
}
async function remove(item) {
  if (!await confirmAction({
    title:item ? '删除通知' : '清空已读通知',
    message:item ? `删除「${item.title}」？` : '将删除通知中心的全部已读消息。',
    confirmLabel:item ? '删除通知' : '清空已读', danger:true,
  })) return;
  try {
    await api('/api/notifications/' + (item ? item.id : 'read'), {method:'DELETE'});
    if (item && String(item.id) === props.selectedId) location.hash = '#/notifications';
    await load();
  } catch (failure) { error.value = failure.message; }
}
watch([category, () => props.version, () => props.selectedId], () => load(), { immediate: true });
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>通知中心</h1><p class="muted">{{ result.unread }} 条未读通知</p></div>
      <div class="button-row"><button class="button" :disabled="!result.unread" @click="read()"><CheckCheck :size="19" />全部标为已读</button><button class="button" @click="remove()"><Trash2 :size="17" />清空已读</button></div>
    </div>
    <div class="filters" aria-label="通知分类"><button class="filter" :aria-pressed="!category" @click="category = ''">全部</button><button v-for="(label, key) in notificationLabels" :key="key" class="filter" :aria-pressed="category === key" @click="category = key">{{ label }}</button></div>
    <p v-if="error" class="field-error" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted" role="status">正在读取通知…</p>
    <div v-else-if="!result.items.length" class="glass empty"><Bell :size="23" /><div><strong>此分类暂无通知</strong><p>试验提醒、异常和待办消息都会汇到这里。</p></div><button v-if="category" class="button" @click="category=''">清空筛选</button><a v-else class="button" href="#/settings">查看提醒设置</a></div>
    <div v-else class="glass panel">
      <article v-for="item in result.items" :key="item.id" :id="'notice-' + item.id" class="notice-row" :data-category="item.category"
        :class="{ 'notice-unread': !item.readAt, 'focused-notice': String(item.id) === selectedId }">
        <span class="section-icon"><component :is="icons[item.category] || Bell" :size="18" /></span>
        <div>
          <div class="notice-meta"><span>{{ notificationLabels[item.category] }}</span><time>{{ dateLabel(item.createdAt) }}</time><span v-if="!item.readAt" class="notice-state">未读</span><span v-else>已读</span></div>
          <h2>{{ item.title }}</h2><p>{{ item.body }}</p>
          <a v-if="item.link" class="subtle-link" :href="item.link" :target="item.link.startsWith('http') ? '_blank' : undefined" rel="noopener noreferrer" @click="!item.readAt && read(item)">打开相关页面<ExternalLink :size="14" /></a>
        </div>
        <div class="notice-actions">
          <button v-if="!item.readAt" class="icon-button" title="标为已读" :aria-label="`标为已读：${item.title}`" @click="read(item)"><Check :size="18" /></button>
          <button class="icon-button danger" :aria-label="`删除通知：${item.title}`" @click="remove(item)"><Trash2 :size="16" /></button>
        </div>
      </article>
      <button v-if="result.nextBefore" class="button load-more" @click="load(true)">加载更多</button>
    </div>
  </section>
</template>
