<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Check, ClipboardList, GripVertical, Pencil, Pin, Plus, StickyNote, Trash2, X } from 'lucide-vue-next';
import { confirmAction } from './confirm.js';
import { api, dateLabel, dueToday, localInput, priorityLabels, toTimestamp } from './lib.js';

const props = defineProps({ now: { type: Number, required: true }, create: Boolean, selectedId: String });
const todos = ref([]);
const filter = ref('open');
const editor = ref(null);
const error = ref('');
const busy = ref(false);
const loading = ref(true);
const filters = { open: '未完成', today: '今日', done: '已完成', all: '全部' };
const repeats = { none: '不重复', daily: '每天', weekly: '每周', weekdays: '工作日', monthly: '每月' };
const dragging = ref(null);
const drop = ref(null);
let gesture;
let touchWait;
let animation;
const tags = computed(() => [...new Set(['工作', '生活', ...todos.value.map(item => item.tag).filter(Boolean)])]);
const visible = computed(() => todos.value.filter(item => {
  if (filter.value === 'open') return !item.completed;
  if (filter.value === 'today') return dueToday(item, props.now);
  if (filter.value === 'done') return item.completed;
  return true;
}));
const tab = ref('todos');
const notes = ref([]);
const notesLoading = ref(false);
const noteError = ref('');
const noteBusy = ref(false);
const noteDraft = ref({ content: '', color: 'default' });
const noteEditor = ref(null);
const noteColors = [
  { key: 'default', label: '默认' },
  { key: 'yellow', label: '黄色' },
  { key: 'green', label: '绿色' },
  { key: 'pink', label: '粉色' },
  { key: 'purple', label: '紫色' },
  { key: 'blue', label: '蓝色' },
];

async function load(quiet = false) {
  if (!quiet) loading.value = true;
  try { todos.value = await api('/api/todos'); }
  catch (failure) { error.value = failure.message; }
  finally { loading.value = false; }
}
async function loadNotes(quiet = false) {
  if (!quiet) notesLoading.value = true;
  try { notes.value = await api('/api/notes'); }
  catch (failure) { noteError.value = failure.message; }
  finally { notesLoading.value = false; }
}
async function createNote() {
  if (!noteDraft.value.content.trim()) return;
  noteBusy.value = true;
  noteError.value = '';
  try {
    await api('/api/notes', { method: 'POST', body: { content: noteDraft.value.content, color: noteDraft.value.color } });
    noteDraft.value = { content: '', color: 'default' };
    await loadNotes(true);
  } catch (failure) { noteError.value = failure.message; }
  finally { noteBusy.value = false; }
}
function startEditNote(note) {
  noteEditor.value = { id: note.id, content: note.content, color: note.color };
}
async function saveNoteEdit() {
  if (!noteEditor.value) return;
  noteBusy.value = true;
  noteError.value = '';
  try {
    await api('/api/notes/' + noteEditor.value.id, { method: 'PATCH', body: { content: noteEditor.value.content, color: noteEditor.value.color } });
    noteEditor.value = null;
    await loadNotes(true);
  } catch (failure) { noteError.value = failure.message; }
  finally { noteBusy.value = false; }
}
async function togglePin(note) {
  noteBusy.value = true;
  noteError.value = '';
  try {
    await api('/api/notes/' + note.id, { method: 'PATCH', body: { pinned: !note.pinned } });
    await loadNotes(true);
  } catch (failure) { noteError.value = failure.message; }
  finally { noteBusy.value = false; }
}
async function removeNote(note) {
  if (!await confirmAction({ title: '删除随心记', message: '删除这条随心记？', confirmLabel: '删除', danger: true })) return;
  noteError.value = '';
  try {
    await api('/api/notes/' + note.id, { method: 'DELETE' });
    notes.value = notes.value.filter(item => item.id !== note.id);
  } catch (failure) { noteError.value = failure.message; }
}
function edit(item) {
  error.value = '';
  editor.value = item
    ? { ...item, time: localInput(item.dueAt), subtasks: item.subtasks.map(subtask => ({ ...subtask })) }
    : { title: '', notes: '', time: '', priority: 'medium', tag: '工作', repeatRule: 'none', subtasks: [] };
}
async function save() {
  busy.value = true;
  error.value = '';
  try {
    const { id, title, notes, time, priority, tag, repeatRule, subtasks } = editor.value;
    await api('/api/todos' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: { title, notes, priority, tag, repeatRule, subtasks, dueAt: toTimestamp(time) } });
    if (props.create) location.hash = '#/todos';
    editor.value = null;
    await load();
  } catch (failure) {
    error.value = failure.message;
  } finally { busy.value = false; }
}
function cancel() {
  editor.value = null;
  error.value = '';
  if (props.create) location.hash = '#/todos';
}
async function toggle(item) {
  busy.value = true;
  error.value = '';
  try {
    const updated = await api('/api/todos/' + item.id, { method: 'PATCH', body: { completed: !item.completed } });
    const apply = () => {
      todos.value = todos.value.map(todo => todo.id === updated.id ? updated : todo);
      load(true);
    };
    if (updated.completed) {
      // 动画先呈现勾选状态，再让当前筛选移走完成项。
      Object.assign(item, { animating: true });
      setTimeout(apply, 220);
    } else {
      apply();
    }
  } catch (failure) { error.value = failure.message; }
  finally { busy.value = false; }
}
async function remove(item) {
  if (!await confirmAction({ title: '删除待办', message: `删除「${item.title}」及其子任务？`, confirmLabel: '删除待办', danger: true })) return;
  error.value = '';
  try {
    await api('/api/todos/' + item.id, { method: 'DELETE' });
    todos.value = todos.value.filter(todo => todo.id !== item.id);
  } catch (failure) { error.value = failure.message; }
}
async function toggleSubtask(todo, subtask) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const updated = await api(`/api/todos/${todo.id}/subtasks/${subtask.id}`, { method: 'PATCH', body: { completed: !subtask.completed } });
    todos.value = todos.value.map(item => item.id === todo.id ? updated : item);
  } catch (failure) { error.value = failure.message; }
  finally { busy.value = false; }
}

async function moveItem(id, targetId, after) {
  if (busy.value || id === targetId) return;
  const item = visible.value.find(todo => todo.id === id);
  if (!item) return;
  const order = visible.value.filter(todo => todo.completed === item.completed).map(todo => todo.id);
  const ids = order.filter(itemId => itemId !== id);
  const target = ids.indexOf(targetId);
  if (target < 0) return;
  ids.splice(target + Number(after), 0, id);
  if (ids.every((itemId, index) => itemId === order[index])) return;
  busy.value = true;
  error.value = '';
  try {
    await api('/api/todos/order', { method: 'PUT', body: { ids } });
    await load(true);
  } catch (failure) { error.value = failure.message; }
  finally { busy.value = false; }
}
function keyboardMove(item, direction) {
  const group = visible.value.filter(todo => todo.completed === item.completed);
  const index = group.findIndex(todo => todo.id === item.id);
  const neighbor = group[index + direction];
  if (neighbor) moveItem(item.id, neighbor.id, direction > 0);
}
function clearGesture() {
  clearTimeout(touchWait);
  cancelAnimationFrame(animation);
  animation = undefined;
  gesture = undefined;
  dragging.value = null;
  drop.value = null;
}
function beginDrag(event, item) {
  if (busy.value || gesture || event.button !== 0) return;
  gesture = { id: event.pointerId, itemId: item.id, x: event.clientX, y: event.clientY,
    startX: event.clientX, startY: event.clientY, completed: item.completed };
  event.currentTarget.setPointerCapture(event.pointerId);
  if (event.pointerType === 'touch') touchWait = setTimeout(() => { if (gesture) dragging.value = item.id; }, 360);
  else dragging.value = item.id;
}
function trackDrop() {
  animation = undefined;
  if (!gesture || dragging.value == null) return;
  const { x, y, itemId, completed } = gesture;
  const row = document.elementFromPoint(x, y)?.closest('[data-todo-id]');
  const id = Number(row?.dataset.todoId);
  if (row && id !== itemId && visible.value.some(item => item.id === id && item.completed === completed)) {
    const { top, height } = row.getBoundingClientRect();
    drop.value = { id, after: y >= top + height / 2 };
  } else drop.value = null;
  const gap = 55;
  const movement = y < gap ? -10 : y > innerHeight - gap ? 10 : 0;
  if (movement) {
    window.scrollBy(0, movement);
    animation = requestAnimationFrame(trackDrop);
  }
}
function dragMove(event) {
  if (event.pointerId !== gesture?.id) return;
  gesture.x = event.clientX;
  gesture.y = event.clientY;
  if (dragging.value == null && Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) > 10) return clearGesture();
  if (dragging.value != null && animation === undefined) animation = requestAnimationFrame(trackDrop);
}
function dragEnd(event) {
  if (event.pointerId !== gesture?.id) return;
  const id = dragging.value;
  const target = drop.value;
  clearGesture();
  if (id != null && target) moveItem(id, target.id, target.after);
}
watch([() => props.selectedId, todos], async ([id]) => {
  if (!id) return;
  filter.value = 'all';
  await nextTick();
  document.getElementById(`todo-${Number(id)}`)?.scrollIntoView({ block: 'center' });
}, { immediate: true });
onMounted(() => {
  if (props.create) edit();
  loadNotes();
  load().then(async () => {
    if (!props.selectedId) return;
    await nextTick();
    document.getElementById(`todo-${Number(props.selectedId)}`)?.scrollIntoView({ block: 'center' });
  });
});
onBeforeUnmount(clearGesture);
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>{{ tab === 'notes' ? '随心记' : '待办事项' }}</h1><p class="muted">{{ tab === 'notes' ? '随手记灵感和想法，像便签一样，不用设截止日期。' : '跟踪工作和生活中的截止事项。' }}</p></div><button v-if="tab === 'todos'" class="primary" @click="edit()"><Plus :size="18" />新建待办</button></div>
    <div class="filters" aria-label="备忘切换"><button class="filter" :aria-pressed="tab === 'todos'" @click="tab = 'todos'">待办事项（{{ todos.filter(item => !item.completed).length }}）</button><button class="filter" :aria-pressed="tab === 'notes'" @click="tab = 'notes'">随心记（{{ notes.length }}）</button></div>
    <form v-if="tab === 'todos' && editor" class="glass panel form-grid" @submit.prevent="save">
      <h2 class="span-all">{{ editor.id ? '编辑待办' : '新建待办' }}</h2>
      <label class="field span-all">标题<input v-model.trim="editor.title" required maxlength="200"></label>
      <label class="field">到期时间（北京时间）<input v-model="editor.time" :required="editor.repeatRule !== 'none'" type="datetime-local"></label>
      <label class="field">优先级<select v-model="editor.priority"><option v-for="(label, key) in priorityLabels" :key="key" :value="key">{{ label }}</option></select></label>
      <label class="field">标签<input v-model.trim="editor.tag" list="todo-tags" required maxlength="30" placeholder="工作、生活或自定义标签"><datalist id="todo-tags"><option v-for="tag in tags" :key="tag" :value="tag"></option></datalist></label>
      <label class="field">重复<select v-model="editor.repeatRule"><option v-for="(label, key) in repeats" :key="key" :value="key">{{ label }}</option></select></label>
      <label class="field span-all">备注<textarea v-model="editor.notes" rows="3" maxlength="8000"></textarea></label>
      <div class="span-all subtask-editor">
        <label v-for="(subtask, index) in editor.subtasks" :key="subtask.id ?? `new-${index}`" class="subtask-field">
          <span class="sr-only">子任务 {{ index + 1 }}</span><input v-model.trim="subtask.title" required maxlength="200" placeholder="子任务标题">
          <button class="icon-button" type="button" :aria-label="`移除子任务 ${index + 1}`" @click="editor.subtasks.splice(index, 1)"><X :size="16" /></button>
        </label>
        <button class="button" type="button" :disabled="editor.subtasks.length >= 50" @click="editor.subtasks.push({ title: '', completed: false })"><Plus :size="16" />添加子任务</button>
      </div>
      <div class="button-row span-all"><button class="primary" :disabled="busy">保存待办</button><button type="button" class="button" @click="cancel"><X :size="16" />取消</button></div>
    </form>
    <p v-if="error" class="field-error" role="alert">{{ error }}</p>
    <div v-if="tab === 'todos'" class="filters" aria-label="待办筛选"><button v-for="(label, key) in filters" :key="key" class="filter" :aria-pressed="filter === key" @click="filter = key">{{ label }}</button></div>
    <p v-if="tab === 'todos' && loading" class="muted" role="status">正在读取待办…</p>
    <div v-else-if="tab === 'todos' && !visible.length" class="glass empty"><ClipboardList :size="23" /><div><strong>{{ todos.length ? '没有符合筛选条件的待办' : '还没有待办' }}</strong><p>{{ todos.length ? '换个筛选看看，或者新建一条。' : '想到什么随手记下来，到期会提醒你。' }}</p><button v-if="todos.length" class="button" @click="filter = 'all'">清空筛选</button><button v-else class="button" @click="edit()">新建待办</button></div></div>
    <div v-else-if="tab === 'todos'" class="glass panel">
      <TransitionGroup name="todo" tag="ul" class="todo-list">
        <li v-for="item in visible" :id="`todo-${item.id}`" :key="item.id" :data-todo-id="item.id" class="todo-item" :class="{ done: item.completed || item.animating, 'todo-highlight': Number(selectedId) === item.id, 'todo-dragging': dragging === item.id, 'todo-drop-before': drop?.id === item.id && !drop.after, 'todo-drop-after': drop?.id === item.id && drop.after }">
          <button class="todo-check" role="checkbox" :aria-checked="item.completed || Boolean(item.animating)" :aria-label="`切换完成状态：${item.title}`" :disabled="busy || item.animating" @click="toggle(item)"><Check :size="16" /></button>
          <div class="todo-copy">
            <strong>{{ item.title }}</strong><p v-if="item.notes">{{ item.notes }}</p>
            <div class="todo-meta"><span v-if="item.tag" class="pill">{{ item.tag }}</span><span :class="{ warning: item.priority === 'high' }">{{ priorityLabels[item.priority] }}优先级</span><time v-if="item.dueAt" :class="{ danger: !item.completed && item.dueAt < now }">{{ !item.completed && item.dueAt < now ? '逾期 · ' : '' }}{{ dateLabel(item.dueAt) }}</time><span v-if="item.repeatRule !== 'none'">{{ repeats[item.repeatRule] }}</span><span v-if="item.subtasks.length">子任务 {{ item.subtasks.filter(task => task.completed).length }}/{{ item.subtasks.length }}</span></div>
            <ul v-if="item.subtasks.length" class="todo-subtasks">
              <li v-for="subtask in item.subtasks" :key="subtask.id"><label><input type="checkbox" :checked="subtask.completed" :disabled="busy || item.animating" @change="toggleSubtask(item, subtask)"><span>{{ subtask.title }}</span></label></li>
            </ul>
          </div>
          <div class="row-actions"><button class="icon-button todo-grip" :aria-label="`排序 ${item.title}，或按上下方向键移动`" title="拖动排序；触屏长按后拖动" :disabled="busy || item.animating" @pointerdown="beginDrag($event, item)" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="clearGesture" @lostpointercapture="clearGesture" @keydown.up.prevent="keyboardMove(item, -1)" @keydown.down.prevent="keyboardMove(item, 1)"><GripVertical :size="17" /></button><button class="icon-button" :aria-label="`编辑 ${item.title}`" @click="edit(item)"><Pencil :size="16" /></button><button class="icon-button danger" :aria-label="`删除 ${item.title}`" :disabled="item.animating" @click="remove(item)"><Trash2 :size="16" /></button></div>
        </li>
      </TransitionGroup>
    </div>
    <div v-if="tab === 'notes'" class="stack">
      <form class="glass panel note-add" @submit.prevent="createNote">
        <textarea v-model="noteDraft.content" rows="3" maxlength="8000" placeholder="随手记点什么，灵感、想法、备忘都可以…" required></textarea>
        <div class="note-add-row">
          <div class="note-colors" role="group" aria-label="便签颜色">
            <button v-for="color in noteColors" :key="color.key" type="button" class="note-dot" :class="[color.key, { selected: noteDraft.color === color.key }]" :aria-label="color.label" :title="color.label" @click="noteDraft.color = color.key"></button>
          </div>
          <button class="primary" :disabled="noteBusy || !noteDraft.content.trim()">记下来</button>
        </div>
      </form>
      <p v-if="noteError" class="field-error" role="alert">{{ noteError }}</p>
      <p v-if="notesLoading" class="muted" role="status">正在读取随心记…</p>
      <div v-else-if="!notes.length" class="glass empty"><StickyNote :size="23" /><div><strong>还没有随心记</strong><p>想到什么随手记下来，不用设截止日期和优先级。</p></div></div>
      <div v-else class="note-grid">
        <article v-for="note in notes" :key="note.id" class="glass note-card" :class="['note-' + note.color, { pinned: note.pinned }]">
          <div v-if="noteEditor?.id === note.id" class="note-edit">
            <textarea v-model="noteEditor.content" rows="4" maxlength="8000"></textarea>
            <div class="note-add-row">
              <div class="note-colors" role="group" aria-label="便签颜色">
                <button v-for="color in noteColors" :key="color.key" type="button" class="note-dot" :class="[color.key, { selected: noteEditor.color === color.key }]" :aria-label="color.label" :title="color.label" @click="noteEditor.color = color.key"></button>
              </div>
              <div class="button-row"><button class="primary" :disabled="noteBusy" @click="saveNoteEdit">保存</button><button type="button" class="button" @click="noteEditor = null">取消</button></div>
            </div>
          </div>
          <template v-else>
            <p class="note-content">{{ note.content }}</p>
            <div class="note-foot"><time>{{ dateLabel(note.updatedAt) }}</time><span v-if="note.pinned" class="pill">已置顶</span>
              <div class="row-actions">
                <button class="icon-button" :aria-label="note.pinned ? '取消置顶' : '置顶'" :title="note.pinned ? '取消置顶' : '置顶'" @click="togglePin(note)"><Pin :size="16" /></button>
                <button class="icon-button" aria-label="编辑随心记" @click="startEditNote(note)"><Pencil :size="16" /></button>
                <button class="icon-button danger" aria-label="删除随心记" @click="removeNote(note)"><Trash2 :size="16" /></button>
              </div>
            </div>
          </template>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.todo-highlight { outline: 2px solid var(--accent, #1e9f91); outline-offset: -2px; border-radius: .6rem; }
.todo-grip { touch-action: none; cursor: grab; }
.todo-dragging { opacity: .58; }
.todo-dragging .todo-grip { cursor: grabbing; }
.todo-drop-before { box-shadow: inset 0 2px var(--accent, #1e9f91); }
.todo-drop-after { box-shadow: inset 0 -2px var(--accent, #1e9f91); }
.todo-subtasks { list-style: none; padding: 0; margin: .4rem 0 0; }
.todo-subtasks label { min-height: 2rem; display: flex; align-items: center; gap: .4rem; cursor: pointer; }
.todo-subtasks input { inline-size: 1.05rem; block-size: 1.05rem; flex: none; }
.todo-subtasks input:checked + span { color: var(--muted); text-decoration: line-through; }
.subtask-editor, .subtask-field { display: grid; gap: .45rem; }
.subtask-editor > button { justify-self: start; }
.subtask-field { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
.todo-copy strong { overflow-wrap: anywhere; }
.note-add textarea { width: 100%; }
.note-add-row { display: flex; align-items: center; justify-content: space-between; gap: .6rem; margin-top: .6rem; flex-wrap: wrap; }
.note-colors { display: flex; align-items: center; gap: .5rem; }
.note-dot { width: 26px; height: 26px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0; }
.note-dot.selected { border-color: var(--text); box-shadow: 0 0 0 2px var(--line); }
.note-dot.default { background: #dfe8f2; }
.note-dot.yellow { background: #f6d365; }
.note-dot.green { background: #7ed3a5; }
.note-dot.pink { background: #f2a7c3; }
.note-dot.purple { background: #b39ddb; }
.note-dot.blue { background: #7fb3e8; }
.note-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .8rem; }
.note-card { padding: .9rem 1rem; border-left: 4px solid var(--note-accent, transparent); }
.note-card.note-yellow { --note-accent: #e8b93e; }
.note-card.note-green { --note-accent: #3fbf8f; }
.note-card.note-pink { --note-accent: #e58bb1; }
.note-card.note-purple { --note-accent: #9b7ede; }
.note-card.note-blue { --note-accent: #5b9bd5; }
.note-content { white-space: pre-wrap; margin: 0 0 .6rem; }
.note-foot { display: flex; align-items: center; gap: .6rem; color: var(--muted); font-size: .88rem; }
.note-foot .row-actions { margin-left: auto; }
.note-edit textarea { width: 100%; }
@media (max-width: 520px) {
  .todo-item > .row-actions { flex-wrap: nowrap; justify-content: flex-end; max-width: none; }
  .note-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
