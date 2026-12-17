<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Bell, ClipboardList, FlaskConical, Image, Search, SearchX, X } from 'lucide-vue-next';
import { api, notificationLabels } from './lib.js';

const open = defineModel({ type:Boolean, default:false });
const dialog = ref(null);
const input = ref(null);
const query = ref('');
const groups = ref({});
const cursor = ref(0);
const state = ref('');
let timer;
let sequence = 0;
const sections = [{key:'projects', label:'试验项目', icon:FlaskConical}, {key:'photos', label:'试验照片', icon:Image}, {key:'todos', label:'待办事项', icon:ClipboardList}, {key:'notifications', label:'通知', icon:Bell}];
const results = computed(() => sections.flatMap(section => (groups.value[section.key] ?? []).map(item => ({...item, group:section.key}))));

watch(open, async value => {
  if (value) {
    dialog.value.showModal();
    await nextTick();
    input.value?.focus();
  } else {
    dialog.value?.close();
    query.value = '';
  }
});
watch(query, value => {
  const request = ++sequence;
  clearTimeout(timer);
  groups.value = {};
  cursor.value = 0;
  state.value = value.trim() ? '正在搜索…' : '';
  if (!value.trim()) return;
  timer = setTimeout(async () => {
    try {
      const response = await api('/api/search?q=' + encodeURIComponent(value.trim()));
      if (request !== sequence) return;
      groups.value = response;
      state.value = results.value.length ? '' : '没有找到匹配项';
    } catch (error) { if (request === sequence) state.value = error.message; }
  }, 135);
});
function hotkey(event) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    open.value = true;
  }
}
function step(delta) {
  if (!results.value.length) return;
  cursor.value = (cursor.value + delta + results.value.length) % results.value.length;
  dialog.value.querySelector('[data-selected="true"]')?.scrollIntoView({block:'nearest'});
}
function choose(item = results.value[cursor.value]) {
  if (!item) return;
  location.hash = item.link;
  open.value = false;
}
function selected(group, id) { return results.value[cursor.value]?.group === group && results.value[cursor.value]?.id === id; }
onMounted(() => window.addEventListener('keydown', hotkey));
onUnmounted(() => { clearTimeout(timer); window.removeEventListener('keydown', hotkey); });
</script>

<template>
  <dialog ref="dialog" class="glass glass-dialog find-dialog" aria-label="全局搜索"
    @cancel.prevent="open = false" @click.self="open = false">
    <div class="dialog-body stack" @click.stop>
      <div class="find-input"><Search :size="20" /><input ref="input" v-model="query" type="search"
        aria-label="搜索工作台" placeholder="搜索项目、样品 SN、待办、通知" maxlength="100"
        @keydown.down.prevent="step(1)" @keydown.up.prevent="step(-1)" @keydown.enter.prevent="choose()">
        <button class="icon-button" aria-label="关闭搜索" @click="open = false"><X :size="20" /></button>
      </div>
      <div v-if="state === '没有找到匹配项'" class="empty plain-empty">
        <SearchX :size="22" /><p role="status">{{ state }}</p><button class="button" @click="query=''; input?.focus()">清空搜索</button>
      </div>
      <p v-else-if="state" class="muted" role="status">{{ state }}</p>
      <div v-if="results.length" class="find-results">
        <template v-for="section in sections" :key="section.key">
          <section v-if="groups[section.key]?.length" class="find-section">
            <h2>{{ section.label }}</h2>
            <button v-for="item in groups[section.key]" :key="item.id" class="find-option"
              type="button" :data-selected="selected(section.key, item.id)" @click="choose(item)">
              <img v-if="item.thumb" :src="item.thumb" alt="" class="find-thumb" /><component v-else :is="section.icon" :size="17" /><span>{{ item.title }}</span>
              <small>{{ notificationLabels[item.detail] || item.detail }}</small>
            </button>
          </section>
        </template>
      </div>
    </div>
  </dialog>
</template>
