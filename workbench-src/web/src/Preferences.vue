<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Bell, Clock, Copy, Download, KeyRound, LogOut, Monitor, Moon, ShieldCheck, Sun } from 'lucide-vue-next';
import { api } from './lib.js';
import AdvancedSettings from './AdvancedSettings.vue';
import NewsSources from './productivity/NewsSources.vue';
import { confirmAction } from './confirm.js';

const emit = defineEmits(['theme', 'logout', 'changed']);
const props = defineProps({ section:String });
const settings = ref(null);
const loading = ref(true);
const token = ref('');
const feedback = ref({});
const password = ref({ currentPassword: '', newPassword: '' });
const active = ref('');
const permission = ref('Notification' in window ? Notification.permission : 'unsupported');
const permissionLabel = computed(() => ({
  granted: '已授权', default: '待授权', denied: '已拒绝，请在浏览器站点权限中调整', unsupported: '当前浏览器环境不支持',
})[permission.value]);

async function action(section, work) {
  feedback.value[section] = null;
  active.value = section;
  try {
    const text = await work();
    if (text) feedback.value[section] = { text, error: false };
  } catch (error) {
    feedback.value[section] = { text: error.message, error: true };
  } finally { active.value = ''; }
}
onMounted(async () => {
  await action('load', async () => { settings.value = await api('/api/settings'); });
  loading.value = false;
});
watch([loading, () => props.section], async ([pending, section]) => {
  if (pending || section !== 'news') return;
  await nextTick();
  document.getElementById('news-source-settings')?.scrollIntoView({block:'start'});
});
function save() {
  action('reminders', async () => {
    const { endReminderMinutes, defaultInspectionHours, todoReminderMinutes } = settings.value;
    update(await api('/api/settings', { method: 'PATCH', body: {endReminderMinutes, defaultInspectionHours, todoReminderMinutes} }));
    return '已保存提醒设置。';
  });
}
function update(value) {
  settings.value = value;
  emit('changed', value);
}
function changeTheme(theme) {
  action('theme', async () => {
    const result = await api('/api/settings', { method: 'PATCH', body: { theme } });
    update(result);
    emit('theme', result.theme);
  });
}
async function generate() {
  if (settings.value.hasNotifyToken && !await confirmAction({title:'重置推送令牌',message:'旧推送令牌将立即失效。',confirmLabel:'重置令牌',danger:true})) return;
  action('token', async () => {
    const created = await api('/api/settings/notify-token', { method: 'POST' });
    token.value = created.token;
    settings.value.hasNotifyToken = true;
    return '请保存新令牌。离开页面后只能重置。';
  });
}
async function copy() {
  try {
    await navigator.clipboard.writeText(token.value);
    feedback.value.token = { text: '令牌已复制。', error: false };
  } catch {
    feedback.value.token = { text: '请在令牌输入框内手动选择并复制。', error: false };
  }
}
function changePassword() {
  action('password', async () => {
    await api('/api/auth/password', { method: 'PATCH', body: password.value });
    password.value = { currentPassword: '', newPassword: '' };
    return '密码已更新，其他设备需重新登录。';
  });
}
async function authorize() {
  try { permission.value = await Notification.requestPermission(); }
  catch (error) { feedback.value.browser = { text: error.message, error: true }; }
}
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>设置与备份</h1><p class="muted">管理提醒、外观、账号和数据。</p></div></div>
    <p v-if="loading" role="status" class="muted">正在读取设置…</p>
    <p v-else-if="feedback.load" role="alert" class="field-error">{{ feedback.load.text }}</p>
    <div v-else-if="settings" class="settings-grid">
      <section class="glass panel stack settings-wide">
        <div class="heading-title"><span class="section-icon"><Clock :size="18" /></span><h2>提醒规则</h2></div>
        <form class="form-grid" @submit.prevent="save">
          <label class="field">试验结束提醒提前量（分钟）<input v-model.number="settings.endReminderMinutes" type="number" min="0" max="10080" required></label>
          <label class="field">默认巡检间隔（小时）<input v-model.number="settings.defaultInspectionHours" type="number" min="0" max="168" step="any" required></label>
          <label class="field">待办到期提醒提前量（分钟）<input v-model.number="settings.todoReminderMinutes" type="number" min="0" max="10080" required></label>
          <p class="muted span-all">提前量为 0 时在到期时提醒。巡检间隔为 0 时关闭默认巡检提醒。</p>
          <div class="button-row span-all"><button class="primary" :disabled="Boolean(active)">保存提醒规则</button><span v-if="feedback.reminders" :class="feedback.reminders.error ? 'danger' : 'success'" role="status">{{ feedback.reminders.text }}</span></div>
        </form>
      </section>
      <section class="glass panel stack">
        <div class="heading-title"><span class="section-icon"><Sun :size="18" /></span><h2>界面主题</h2></div>
        <div class="filters" aria-label="主题">
          <button class="filter" :aria-pressed="settings.theme === 'system'" :disabled="Boolean(active)" @click="changeTheme('system')"><Monitor :size="16" />跟随系统</button>
          <button class="filter" :aria-pressed="settings.theme === 'dark'" :disabled="Boolean(active)" @click="changeTheme('dark')"><Moon :size="16" />深色</button>
          <button class="filter" :aria-pressed="settings.theme === 'light'" :disabled="Boolean(active)" @click="changeTheme('light')"><Sun :size="16" />浅色</button>
        </div>
        <p v-if="feedback.theme" class="field-error" role="alert">{{ feedback.theme.text }}</p>
      </section>
      <AdvancedSettings :settings="settings" @changed="update" />
      <NewsSources id="news-source-settings" class="settings-wide" />
      <section class="glass panel stack">
        <div class="heading-title"><span class="section-icon"><Bell :size="18" /></span><h2>浏览器系统通知</h2></div>
        <p class="muted">当工作台在后台时显示系统通知。当前状态：{{ permissionLabel }}</p>
        <div><button class="button" :disabled="permission !== 'default'" @click="authorize">请求通知权限</button></div>
        <p v-if="feedback.browser" class="field-error" role="alert">{{ feedback.browser.text }}</p>
      </section>
      <section class="glass panel stack">
        <div class="heading-title"><span class="section-icon"><KeyRound :size="18" /></span><h2>外部推送令牌</h2></div>
        <p class="muted">将令牌交给外部智能体，用于向工作台推送通知。</p>
        <div><button class="button" :disabled="Boolean(active)" @click="generate">{{ settings.hasNotifyToken ? '重置令牌' : '生成令牌' }}</button></div>
        <div v-if="token" class="token-row"><input :value="token" readonly aria-label="新推送令牌" @focus="$event.target.select()"><button class="icon-button" aria-label="复制令牌" @click="copy"><Copy :size="17" /></button></div>
        <p v-if="feedback.token" :class="feedback.token.error ? 'danger' : 'success'" role="status">{{ feedback.token.text }}</p>
      </section>
      <section class="glass panel stack">
        <div class="heading-title"><span class="section-icon"><Download :size="18" /></span><h2>全量数据备份</h2></div>
        <p class="muted">ZIP 包含 SQLite 数据库、试验照片、聊天室全部记录与附件、配置文件和恢复说明，可整包迁移到新服务器。</p>
        <div><a class="button" href="/api/settings/backup" download><Download :size="17" />下载备份</a></div>
      </section>
      <section class="glass panel stack settings-wide">
        <div class="heading-title"><span class="section-icon"><ShieldCheck :size="18" /></span><h2>账号安全</h2></div>
        <form class="form-grid" @submit.prevent="changePassword">
          <label class="field">当前密码<input v-model="password.currentPassword" type="password" autocomplete="current-password" required></label>
          <label class="field">新密码<input v-model="password.newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="72" required></label>
          <div class="button-row span-all"><button class="button" :disabled="Boolean(active)">更新密码</button><button class="button" type="button" @click="$emit('logout')"><LogOut :size="17" />退出登录</button></div>
          <p v-if="feedback.password" class="span-all" :class="feedback.password.error ? 'danger' : 'success'" role="status">{{ feedback.password.text }}</p>
        </form>
      </section>
    </div>
  </section>
</template>
