<script setup>
import { nextTick, onMounted, ref } from 'vue';
import MarkdownIt from 'markdown-it';
import { Activity, FileText, Send } from 'lucide-vue-next';
import { api, dateLabel } from './lib.js';

const messages = ref([]);
const message = ref('');
const busy = ref(false);
const loading = ref(true);
const error = ref('');
const end = ref(null);
const configured = ref(null);
const selectedProjects = ref({});
const memory = ref('');
const memorySaving = ref(false);
const memorySaved = ref(false);
const writing = ref(null);
const recordTypes = { inspection: '巡检', abnormal: '异常', handling: '处理', note: '备注' };
// 禁用原始 HTML 和图片，消息里的链接沿用 MarkdownIt 的协议校验。
const markdown = new MarkdownIt({ html: false, breaks: true }).disable('image');
const defaultLink = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index];
  if (/^https?:\/\//i.test(token.attrGet('href') || '')) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  }
  return defaultLink ? defaultLink(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
};
const scroll = async () => { await nextTick(); end.value?.scrollIntoView({ block: 'nearest' }); };
onMounted(async () => {
  try {
    const [history, status, memoryState] = await Promise.all([api('/api/agent/history'), api('/api/agent/status'), api('/api/agent/memory').catch(() => ({ memory: '' }))]);
    messages.value = history;
    configured.value = status.configured;
    memory.value = memoryState.memory || '';
  }
  catch (failure) { error.value = failure.message; }
  finally { loading.value = false; }
  scroll();
});
async function send() {
  if (!message.value.trim() || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await api('/api/agent/chat', { method: 'POST', body: { message: message.value.trim() } });
    messages.value.push(result.user, result.assistant);
    message.value = '';
    scroll();
  } catch (failure) { error.value = failure.message; }
  finally { busy.value = false; }
}
async function saveMemory() {
  if (memorySaving.value) return;
  memorySaving.value = true;
  memorySaved.value = false;
  try {
    const saved = await api('/api/agent/memory', { method: 'PUT', body: { memory: memory.value } });
    memory.value = saved.memory;
    memorySaved.value = true;
  } catch (failure) { error.value = failure.message; }
  finally { memorySaving.value = false; }
}
function candidate(item) {
  return selectedProjects.value[item.id] || (item.noteDraft.candidates.length === 1 ? item.noteDraft.candidates[0].id : '');
}
async function writeNote(item) {
  const projectId = Number(candidate(item));
  if (!projectId || writing.value) return;
  writing.value = item.id;
  error.value = '';
  try {
    const { assistant, noteDraft } = await api(`/api/agent/notes/${item.id}/confirm`, { method: 'POST', body: { projectId } });
    item.noteDraft = noteDraft;
    if (!messages.value.some(row => row.id === assistant.id)) messages.value.push(assistant);
    scroll();
  } catch (failure) { error.value = failure.message; }
  finally { writing.value = null; }
}
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>智能体对话</h1><p class="muted">{{ configured === false ? '尚未配置模型，可以查询进行中试验的倒计时。' : '可以查询试验、待办和异常记录。' }}</p></div></div>
    <details class="glass panel memory-panel">
      <summary>长期记忆<span class="muted"> · 写下希望智能体一直记住的事实，它每次回答都会带上（对话本身也会一直保留）。</span></summary>
      <label class="field"><span class="sr-only">长期记忆</span><textarea v-model="memory" rows="4" maxlength="4000" placeholder="例如：KH10 每路 MPPT 最大电流 16A；3 号温箱只做低温试验…"></textarea></label>
      <div class="button-row"><button class="button" :disabled="memorySaving" @click="saveMemory">保存记忆</button><span v-if="memorySaved" class="muted">已保存</span></div>
    </details>
    <div class="glass panel chat-panel">
      <div class="chat-history" role="log" aria-live="polite" aria-label="对话记录">
        <p v-if="loading" class="muted" role="status">正在读取对话…</p>
        <div v-else-if="!messages.length" class="chat-empty"><span class="brand-icon"><Activity :size="23" /></span><strong>还没有对话记录。</strong><button class="button" @click="message = '查看试验倒计时'">查看试验倒计时</button></div>
        <div v-for="item in messages" :key="item.id" class="chat-message" :class="{ 'chat-user': item.role === 'user' }">
          <span>{{ item.role === 'user' ? '你' : '工作台助手' }} · {{ dateLabel(item.createdAt) }}</span>
          <div class="chat-markdown" v-html="markdown.render(item.content)" />
          <div v-if="item.noteDraft" class="note-confirm stack">
            <strong class="note-title"><FileText :size="16" />{{ item.noteDraft.projectId ? '记录已写入' : '时间轴记录草稿' }}</strong>
            <label v-if="!item.noteDraft.projectId && item.noteDraft.candidates.length > 1" class="field">试验项目
              <select v-model.number="selectedProjects[item.id]" :disabled="writing === item.id">
                <option :value="undefined" disabled>请选择试验</option>
                <option v-for="project in item.noteDraft.candidates" :key="project.id" :value="project.id">{{ project.name }}</option>
              </select>
            </label>
            <p v-else class="muted">{{ item.noteDraft.candidates.find(project => project.id === (item.noteDraft.projectId || candidate(item)))?.name }}</p>
            <p><strong>{{ recordTypes[item.noteDraft.type] }}</strong> · {{ item.noteDraft.content }}</p>
            <button v-if="!item.noteDraft.projectId" class="primary" :disabled="!configured || !candidate(item) || Boolean(writing)" @click="writeNote(item)">{{ writing === item.id ? '正在写入…' : '确认写入' }}</button>
          </div>
        </div>
        <div ref="end"></div>
      </div>
      <form class="chat-form" @submit.prevent="send">
        <label class="field"><span class="sr-only">消息</span><textarea v-model="message" maxlength="4000" rows="2" placeholder="输入消息…" required @keydown.ctrl.enter.prevent="send"></textarea></label>
        <button class="primary" :disabled="busy || !message.trim()"><Send :size="17" />{{ busy ? '发送中…' : '发送' }}</button>
      </form>
      <p v-if="error" role="alert" class="field-error">{{ error }}</p>
    </div>
  </section>
</template>

<style scoped>
.chat-markdown { overflow-wrap: anywhere; }
.chat-markdown :deep(pre) { overflow: auto; padding: .65rem; border: 1px solid var(--line, #8883); border-radius: .45rem; }
.chat-markdown :deep(code) { font-family: ui-monospace, monospace; }
.chat-markdown :deep(a) { color: var(--accent); text-decoration: underline; }
.chat-markdown :deep(table) { display: block; overflow-x: auto; border-collapse: collapse; }
.chat-markdown :deep(td), .chat-markdown :deep(th) { padding: .25rem .5rem; border: 1px solid var(--line, #8883); }
.note-confirm { margin-top: .75rem; gap: .5rem; padding: .7rem; border: 1px solid var(--line, #8883); border-radius: .65rem; }
.note-title { display: flex; gap: .4rem; align-items: center; }
.note-confirm button { justify-self: start; }
</style>
