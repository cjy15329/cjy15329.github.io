<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Activity, Bell, CalendarDays, ChartNoAxesColumn, CheckSquare2, ChevronRight, ClipboardList, FlaskConical, LayoutGrid, LogOut, Menu, MessageSquareText, MessagesSquare, Newspaper, Plus, Search, Settings2, TriangleAlert, X } from 'lucide-vue-next';
import Dashboard from './Dashboard.vue';
import ProjectWorkspace from './projects/ProjectWorkspace.vue';
import Todos from './Todos.vue';
import News from './News.vue';
import Chat from './Chat.vue';
import RoomChat from './RoomChat.vue';
import Preferences from './Preferences.vue';
import NotificationCenter from './NotificationCenter.vue';
import Statistics from './Statistics.vue';
import GlobalSearch from './GlobalSearch.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import { useNotices } from './use-notices.js';
import { api, dateLabel, notificationLabels } from './lib.js';

const menu = [
  { id: 'home', name: '总览', icon: LayoutGrid },
  { id: 'projects', name: '试验项目', icon: FlaskConical },
  { id: 'todos', name: '待办事项', icon: CheckSquare2 },
  { id: 'news', name: '资讯', icon: Newspaper },
  { id: 'agent', name: '智能体对话', icon: MessageSquareText },
  { id: 'notifications', name: '通知中心', icon: Bell },
  { id: 'settings', name: '设置与备份', icon: Settings2 },
  { id: 'roomchat', name: '聊天室', icon: MessagesSquare },
];
const routes = new Set([...menu.map(entry => entry.id), 'statistics']);
const mobileTabs = [menu[0], menu[1], { id:'quick', name:'新建', icon:Plus }, menu[2], menu[7]];
const mobileExtra = [menu[3], menu[4], { id:'statistics', name:'试验统计', icon:ChartNoAxesColumn }, menu[6], menu[5]];
const noticeIcons = { test:FlaskConical, abnormal:TriangleAlert, todo:ClipboardList, agent:MessageSquareText, system:Bell };
const href = (id) => id === 'home' ? '#/' : '#/' + id;
const locationRoute = () => location.hash.slice(2).split('/').filter(Boolean);
const route = ref(locationRoute());
const current = computed(() => routes.has(route.value[0]) ? route.value[0] : 'home');
const currentName = computed(() => current.value === 'statistics' ? '试验统计' : menu.find(item => item.id === current.value).name);
const now = ref(Date.now());
const more = ref(false);
const quick = ref(false);
const choosingRecord = ref(false);
const availableProjects = ref([]);
const quickError = ref('');
const searchOpen = ref(false);
const user = ref(null);
const needsSetup = ref(false);
const loading = ref(true);
const authBusy = ref(false);
const authError = ref('');
const credentials = ref({ password: '' });
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
const savedTheme = localStorage.getItem('workbench-theme');
const theme = ref(['light','dark','system'].includes(savedTheme) ? savedTheme : 'system');
const settings = ref({});
const unread = ref(0);
const roomUnread = ref(0);
let roomBadgeTimer;
const notificationVersion = ref(0);
const { toasts, show, pause, resume, clear, dismiss, visit, aggregateTitle } = useNotices(unread, settings);
let stream;
let ticker;
let sessionRead = 0;

function applyTheme() {
  const resolved = theme.value === 'system' ? (systemTheme.matches ? 'dark' : 'light') : theme.value;
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#131a22' : '#e6f3fe');
}
watch(theme, value => { localStorage.setItem('workbench-theme', value); applyTheme(); }, { immediate:true });
watch(current, value => { document.body.classList.toggle('in-roomchat', value === 'roomchat'); }, { immediate:true });

function updateSettings(value) {
  settings.value = value;
  if (value.theme) theme.value = value.theme;
}

function onHash() {
  route.value = locationRoute();
  if (route.value[0] === 'roomchat' && route.value[1] === 'mid' && route.value[2]) {
    try { localStorage.setItem('muse.locate', JSON.stringify({ id: Number(route.value[2]), at: Date.now() })); } catch {}
    history.replaceState(null, '', '#/roomchat');
    route.value = ['roomchat'];
  }
  more.value = false;
  quick.value = false;
  choosingRecord.value = false;
  window.scrollTo(0, 0);
}

async function chooseRecord() {
  choosingRecord.value = true;
  quickError.value = '';
  try {
    const items = await api('/api/projects');
    availableProjects.value = items.filter(item => item.status === 'running' || item.status === 'abnormal');
    if (availableProjects.value.length === 1) location.hash = `#/projects/${availableProjects.value[0].id}/record`;
  } catch (error) { quickError.value = error.message; }
}

function connect() {
  stream?.close();
  stream = new EventSource('/api/notifications/stream');
  for (const type of ['ready', 'state', 'notification']) {
    stream.addEventListener(type, (event) => {
      const state = JSON.parse(event.data);
      unread.value = state.unread;
      notificationVersion.value += 1;
      if (state.item && !state.item.readAt) show(state.item);
    });
  }
  stream.onerror = async () => {
    try {
      const state = await api('/api/auth/session');
      if (!state.user) resetSession();
    } catch {
      // EventSource 在网络恢复后自动重连。
    }
  };
}

// 聊天室未读角标：用聊天室自己的登录态（与房间页同源共享）拉一次状态，数出还没读的消息。
async function refreshRoomUnread() {
  if (!user.value) { roomUnread.value = 0; return; }
  try {
    const roomToken = JSON.parse(localStorage.getItem('muse.token') || 'null');
    if (!roomToken) { roomUnread.value = 0; return; }
    const resp = await fetch('/roomchat/api/state', { headers: { Authorization: 'Bearer ' + roomToken } });
    if (!resp.ok) return;
    const state = await resp.json();
    const meName = state.me;
    const currentSid = state.gsessions?.current || 1;
    roomUnread.value = (state.messages || []).filter(m => !m.system && !m.recalled && m.author !== meName && !(m.reads || []).includes(meName) && (m.dmTo ? m.dmTo === meName : (m.sid || 1) === currentSid)).length;
  } catch { /* 拿不到就保持上次的值 */ }
}
watch(current, value => { if (value !== 'roomchat') refreshRoomUnread(); });

function resetSession() {
  sessionRead += 1;
  stream?.close();
  stream = undefined;
  try { localStorage.removeItem('wb-session-user'); } catch {}
  user.value = null;
  unread.value = 0;
  clear();
}

async function startSession(nextUser) {
  user.value = nextUser;
  try { localStorage.setItem('wb-session-user', JSON.stringify(nextUser)); } catch {}
  const version = ++sessionRead;
  connect();
  refreshRoomUnread();
  // 设置不挡首屏：后台加载，回来再应用。
  api('/api/settings').then(settings => {
    if (settings && sessionRead === version) updateSettings(settings);
  }).catch(() => {});
}

async function bootstrap() {
  // 乐观启动：本机存过登录态就先把界面亮出来，会话校验放后台，校验不过再退回登录页。
  let cachedUser = null;
  try { cachedUser = JSON.parse(localStorage.getItem('wb-session-user') || 'null'); } catch {}
  if (cachedUser) {
    user.value = cachedUser;
    loading.value = false;
  } else {
    loading.value = true;
  }
  authError.value = '';
  try {
    const state = await api('/api/auth/session');
    needsSetup.value = state.needsSetup;
    if (state.user) {
      await startSession(state.user);
    } else if (cachedUser) {
      resetSession();
    }
  } catch (error) {
    if (!cachedUser) authError.value = error.message;
  } finally {
    loading.value = false;
  }
}

async function authenticate() {
  authError.value = '';
  authBusy.value = true;
  try {
    const path = needsSetup.value ? '/setup' : '/login';
    const nextUser = await api('/api/auth' + path, { method: 'POST', body: credentials.value });
    credentials.value.password = '';
    needsSetup.value = false;
    await startSession(nextUser);
  } catch (error) {
    authError.value = error.message;
    if (error.status === 409) {
      const state = await api('/api/auth/session').catch(() => null);
      if (state) needsSetup.value = state.needsSetup;
    }
  } finally {
    authBusy.value = false;
  }
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    resetSession();
    location.hash = '#/';
  } catch (error) {
    show({ id: 'logout-error', title: '退出失败', body: error.message, category: 'system' }, true);
  }
}

function followPushLink(event) {
  if (event.data?.type === 'workbench-open-link') location.hash = event.data.hash || '#/notifications';
}

onMounted(() => {
  window.addEventListener('hashchange', onHash);
  window.addEventListener('session-expired', resetSession);
  systemTheme.addEventListener('change', applyTheme);
  navigator.serviceWorker?.addEventListener('message', followPushLink);
  ticker = setInterval(() => { now.value = Date.now(); }, 30000);
  roomBadgeTimer = setInterval(refreshRoomUnread, 60000);
  bootstrap();
  // 空闲时预热聊天室：把房间页面和脚本先拉进缓存，点进聊天室时不用现等下载。
  setTimeout(() => {
    for (const path of ['/roomchat/', '/roomchat/style.css', '/roomchat/app.js', '/roomchat/panels.js', '/roomchat/icons.js', '/roomchat/chat-tools.js', '/roomchat/workspace-tools.js']) {
      fetch(path, { credentials: 'same-origin' }).catch(() => {});
    }
  }, 2500);
});
onUnmounted(() => {
  clearInterval(ticker);
  window.removeEventListener('hashchange', onHash);
  window.removeEventListener('session-expired', resetSession);
  systemTheme.removeEventListener('change', applyTheme);
  navigator.serviceWorker?.removeEventListener('message', followPushLink);
  resetSession();
});
</script>

<template>
  <div class="atmosphere" aria-hidden="true"><i></i><i></i><i></i></div>
  <main v-if="loading" class="login-area"><p role="status">正在打开工作台…</p></main>
  <main v-else-if="!user" class="login-area">
    <section v-glass class="glass login-panel">
      <div class="brand-icon"><Activity :size="23" /></div>
      <h1>{{ needsSetup ? '设置登录密码' : '登录个人工作台' }}</h1>
      <p v-if="needsSetup" class="muted">为此工作台设置一个登录密码，以后登录只需输入密码。</p>
      <form class="stack" @submit.prevent="authenticate">
        <label class="field">密码<input v-model="credentials.password" type="password" :autocomplete="needsSetup ? 'new-password' : 'current-password'" :minlength="needsSetup ? 8 : undefined" required maxlength="72"></label>
        <p v-if="authError" class="field-error" role="alert">{{ authError }}</p>
        <button class="primary" :disabled="authBusy">{{ authBusy ? '正在验证…' : needsSetup ? '创建并登录' : '登录' }}</button>
      </form>
    </section>
  </main>
  <div v-else class="app-shell">
    <a class="skip-link" href="#workspace" @click.prevent="$refs.workspace.focus()">跳到主要内容</a>
    <aside class="sidebar">
      <a class="brand" href="#/"><span class="brand-icon"><Activity :size="21" /></span><span>个人工作台<small>可靠性实验室</small></span></a>
      <nav class="side-menu" aria-label="主导航">
        <a v-for="item in menu" :key="item.id" :href="href(item.id)" :aria-current="current === item.id ? 'page' : undefined">
          <component :is="item.icon" :size="19" aria-hidden="true" /><span>{{ item.name }}</span><span v-if="item.id === 'notifications' && unread" class="sidebar-count">{{ unread }}</span><span v-if="item.id === 'roomchat' && roomUnread" class="sidebar-count">{{ roomUnread > 99 ? '99+' : roomUnread }}</span>
        </a>
      </nav>
      <div class="sidebar-user">
        <span class="avatar" aria-hidden="true">{{ user.username.slice(0, 1).toUpperCase() }}</span>
        <span class="user-name">{{ user.username }}<small>管理员</small></span>
        <button type="button" class="icon-button" aria-label="退出登录" title="退出登录" @click="logout"><LogOut :size="17" /></button>
      </div>
    </aside>

    <div class="app-content">
      <header class="topbar">
        <div class="breadcrumb"><a href="#/" class="desktop-crumb">工作台</a><ChevronRight class="desktop-crumb" :size="14" /><span>{{ currentName }}</span></div>
        <div class="topbar-actions">
          <span class="header-date"><CalendarDays :size="15" />{{ dateLabel(now, { month: 'long', day: 'numeric', weekday: 'long' }) }}</span>
          <button class="icon-button header-search" aria-label="全局搜索" title="全局搜索 (Ctrl+K)" @click="searchOpen = true"><Search :size="20" /></button>
          <a class="bell icon-button desktop-bell" href="#/notifications" :aria-label="`通知中心，${unread} 条未读`" title="通知中心"><Bell :size="20" /><span v-if="unread">{{ unread > 99 ? '99+' : unread }}</span></a>
          <button class="icon-button mobile-header-more" aria-label="更多页面" :aria-expanded="more" @click="more = !more; quick = false"><Menu :size="21" /></button>
        </div>
      </header>
      <main id="workspace" ref="workspace" class="workspace" tabindex="-1">
        <Dashboard v-if="current === 'home'" :now="now" :unread="unread" :settings="settings" />
        <ProjectWorkspace v-else-if="current === 'projects'" :key="route.join('/')" :project-id="route[1] || ''" :settings="settings"
          :initial-inspection="route[2] === 'inspection'" :initial-record="route[2] === 'record'" />
        <Todos v-else-if="current === 'todos'" :key="route[1] || 'todos'" :create="route[1] === 'new'" :selected-id="route[1] || ''" :now="now" />
        <News v-else-if="current === 'news'" />
        <Chat v-else-if="current === 'agent'" />
        <RoomChat v-else-if="current === 'roomchat'" />
        <NotificationCenter v-else-if="current === 'notifications'" :version="notificationVersion" :selected-id="route[1] || ''" />
        <Preferences v-else-if="current === 'settings'" :section="route[1]" @changed="updateSettings" @theme="value => theme = value" @logout="logout" />
        <Statistics v-else-if="current === 'statistics'" />
      </main>
    </div>
    <nav v-if="more" class="mobile-more glass" aria-label="更多页面">
      <a v-for="item in mobileExtra" :key="item.id" :href="href(item.id)" @click="more = false"><component :is="item.icon" :size="18" />{{ item.name }}</a>
    </nav>
    <nav v-if="quick" class="mobile-quick glass" aria-label="快捷新建">
      <template v-if="!choosingRecord">
        <a href="#/projects/new"><FlaskConical :size="18" />新建试验</a>
        <a href="#/todos/new"><ClipboardList :size="18" />新建待办</a>
        <button type="button" @click="chooseRecord"><MessageSquareText :size="18" />记一条记录</button>
      </template>
      <template v-else>
        <button type="button" @click="choosingRecord = false">返回快捷菜单</button>
        <a v-for="project in availableProjects" :key="project.id" :href="`#/projects/${project.id}/record`"><FlaskConical :size="18" />{{ project.name }}</a>
        <p v-if="quickError" class="danger">{{ quickError }}</p>
        <a v-else-if="!availableProjects.length" href="#/projects">查看试验项目</a>
      </template>
    </nav>
    <nav class="bottom-nav" aria-label="移动端导航">
      <template v-for="item in mobileTabs" :key="item.id">
        <button v-if="item.id === 'quick'" type="button" class="mobile-add" :aria-expanded="quick"
          @click="quick = !quick; more = false; choosingRecord = false"><span><component :is="quick ? X : Plus" :size="23" /></span>新建</button>
        <a v-else :href="href(item.id)" :aria-current="current === item.id ? 'page' : undefined">
          <span class="mobile-nav-mark"><component :is="item.icon" :size="19" /><b v-if="item.id === 'notifications' && unread" :aria-label="`${unread} 条未读`">{{ unread > 99 ? '99+' : unread }}</b><b v-if="item.id === 'roomchat' && roomUnread" :aria-label="`${roomUnread} 条聊天室未读`">{{ roomUnread > 99 ? '99+' : roomUnread }}</b></span>
          {{ ({projects:'试验',todos:'待办',notifications:'通知'})[item.id] || item.name }}
        </a>
      </template>
    </nav>
    <GlobalSearch v-model="searchOpen" />

    <div class="toast-region" aria-live="polite" aria-relevant="additions">
      <TransitionGroup name="toast">
        <div v-for="item in toasts" :key="item.id" class="toast-item glass" :data-category="item.category"
          @pointerenter="pause(item.id)" @pointerleave="resume(item.id)" @focusin="pause(item.id)" @focusout="resume(item.id)">
          <a class="toast-open" :href="item.link || '#/notifications'" @click.prevent="visit(item)">
            <span class="toast-icon"><component :is="noticeIcons[item.category] || Bell" :size="17" /></span>
            <span class="toast-content">
              <small>{{ notificationLabels[item.category] }}</small>
              <strong>{{ item.id === 'overflow' ? aggregateTitle() : item.title }}</strong>
              <span v-if="item.body" class="toast-body">{{ item.body }}</span>
            </span>
          </a>
          <button type="button" class="icon-button" aria-label="关闭提示" @click="dismiss(item.id)"><X :size="17" /></button>
        </div>
      </TransitionGroup>
    </div>
  </div>
  <ConfirmDialog />
</template>
