<script setup>
import { computed, onMounted, ref } from 'vue';
import { BellOff, CalendarDays, CloudDownload, Database, Image, Laptop, MessageSquareText, Plus, Trash2 } from 'lucide-vue-next';
import { api, dateLabel, notificationLabels } from './lib.js';
import { confirmAction } from './confirm.js';
import { canPush, disablePush, enablePush, pushSubscribed, registerWorker } from './pwa.js';

const props = defineProps({ settings:{ type:Object, required:true } });
const emit = defineEmits(['changed']);
const quiet = ref({...props.settings.quietHours});
const popups = ref({...props.settings.notificationPopups});
const phrases = ref([...props.settings.timelinePhrases]);
const countdowns = ref(props.settings.countdowns.map(value => ({...value})));
const compress = ref(props.settings.compressPhotos);
const state = ref({});
const busy = ref(new Set());
const storage = ref(null);
const sessions = ref([]);
const worker = ref(null);
const currentSubscription = ref(null);
const publicKey = ref('');
const support = computed(() => canPush && worker.value && publicKey.value);

async function act(section, execute) {
  busy.value.add(section);
  state.value[section] = null;
  try {
    const message = await execute();
    if (message) state.value[section] = { message, error:false };
  } catch (error) { state.value[section] = { message:error.message, error:true }; }
  finally { busy.value.delete(section); }
}
function save(section, patch) {
  return act(section, async () => {
    const result = await api('/api/settings', { method:'PATCH', body:patch });
    if ('countdowns' in patch) countdowns.value = result.countdowns.map(value => ({...value}));
    if ('timelinePhrases' in patch) phrases.value = [...result.timelinePhrases];
    emit('changed', result);
    return '设置已保存';
  });
}
function togglePush() {
  return act('push', async () => {
    if (pushSubscribed.value) {
      await disablePush(worker.value);
      currentSubscription.value = null;
      return '此设备已退订';
    }
    currentSubscription.value = await enablePush(worker.value, publicKey.value, currentSubscription.value);
    return '已为此设备开启推送';
  });
}
async function reap() {
  if (!await confirmAction({ title:'清理残留照片', message:'清理数据目录中已经没有项目引用的照片文件。', confirmLabel:'开始清理', danger:true })) return;
  await act('storage', async () => {
    const result = await api('/api/settings/storage/reap', {method:'POST'});
    storage.value = await api('/api/settings/storage');
    if (result.deferred) return '有正在进行的照片操作，稍后可再次清理';
    return `已清理 ${result.removed} 个文件，释放 ${bytes(result.bytes)}` + (result.failed ? `，${result.failed} 个文件未能清理` : '');
  });
}
async function revoke(session) {
  if (!await confirmAction({ title:'结束设备会话', message:'该设备下次访问时需要重新登录。', confirmLabel:'结束会话', danger:true })) return;
  await act('sessions', async () => {
    await api('/api/auth/sessions/' + session.id, { method:'DELETE' });
    sessions.value = await api('/api/auth/sessions');
    return '会话已结束';
  });
}
function bytes(value) {
  const labels = ['B','KB','MB','GB','TB'];
  let amount = Number(value) || 0;
  let index = 0;
  while (amount >= 1024 && index < labels.length - 1) { amount /= 1024; index += 1; }
  return `${amount.toLocaleString('zh-CN',{maximumFractionDigits:index ? 1 : 0})} ${labels[index]}`;
}
function statusClass(section) { return state.value[section]?.error ? 'danger' : 'success'; }
onMounted(() => {
  act('storage', async () => { storage.value = await api('/api/settings/storage'); });
  act('sessions', async () => { sessions.value = await api('/api/auth/sessions'); });
  if (canPush) act('push', async () => {
    const [value, key] = await Promise.all([registerWorker(), api('/api/push/key')]);
    worker.value = value;
    publicKey.value = key.publicKey;
    const subscription = await value?.pushManager?.getSubscription();
    currentSubscription.value = subscription ?? null;
    if (subscription) {
      const response = await api('/api/push/subscriptions/status', { method:'POST', body:{endpoint:subscription.endpoint} });
      pushSubscribed.value = response.subscribed;
    }
  });
});
</script>

<template>
  <section class="glass panel stack settings-wide">
    <div class="heading-title"><span class="section-icon"><BellOff :size="18" /></span><h2>免打扰和通知分类</h2></div>
    <form class="form-grid" @submit.prevent="save('quiet',{quietHours:quiet,notificationPopups:popups})">
      <label class="check-field span-all"><input v-model="quiet.enabled" type="checkbox">启用免打扰时段（北京时间）</label>
      <label class="field">从<input v-model="quiet.start" type="time" required></label>
      <label class="field">至<input v-model="quiet.end" type="time" required></label>
      <p class="span-all muted">免打扰期间仍会收录通知并累计未读数。关闭单类提醒后，该类通知仅进入通知中心。</p>
      <div class="check-options span-all">
        <label v-for="(label,key) in notificationLabels" :key="key" class="check-field"><input v-model="popups[key]" type="checkbox">{{ label }}</label>
      </div>
      <div class="button-row span-all"><button class="primary" :disabled="busy.has('quiet')">保存通知设置</button><span v-if="state.quiet" :class="statusClass('quiet')" role="status">{{ state.quiet.message }}</span></div>
    </form>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><CloudDownload :size="18" /></span><h2>本设备 Web Push</h2></div>
    <p class="muted">开启后，关闭工作台仍可收到通知。iPhone 和 iPad 需从主屏幕打开已安装的工作台。</p>
    <div><button class="button" :disabled="!support || busy.has('push')" @click="togglePush">{{ pushSubscribed ? '退订本设备' : '启用本设备推送' }}</button></div>
    <p v-if="!support && !busy.has('push') && !state.push" class="muted">当前环境的推送功能暂不可用。</p>
    <p v-if="state.push" :class="statusClass('push')" role="status">{{ state.push.message }}</p>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><Image :size="18" /></span><h2>照片上传</h2></div>
    <form class="stack" @submit.prevent="save('compression',{compressPhotos:compress})">
      <label class="check-field"><input v-model="compress" type="checkbox">压缩大图</label>
      <p class="muted">支持压缩的照片长边缩至 2560px。PNG 截图保留原样。</p>
      <div class="button-row"><button class="button" :disabled="busy.has('compression')">保存照片设置</button><span v-if="state.compression" :class="statusClass('compression')" role="status">{{ state.compression.message }}</span></div>
    </form>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><MessageSquareText :size="18" /></span><h2>时间轴常用语</h2></div>
    <form class="stack" @submit.prevent="save('phrases',{timelinePhrases:phrases})">
      <div v-for="(_,index) in phrases" :key="index" class="setting-edit-row">
        <input v-model="phrases[index]" type="text" required maxlength="100" :aria-label="'常用语 ' + (index + 1)">
        <button type="button" class="icon-button danger" :aria-label="'删除常用语 ' + (index + 1)" @click="phrases.splice(index,1)"><Trash2 :size="17" /></button>
      </div>
      <div class="button-row"><button type="button" class="button" :disabled="phrases.length >= 20" @click="phrases.push('')"><Plus :size="16" />添加常用语</button><button class="button" :disabled="busy.has('phrases')">保存常用语</button></div>
      <p v-if="state.phrases" :class="statusClass('phrases')" role="status">{{ state.phrases.message }}</p>
    </form>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><CalendarDays :size="18" /></span><h2>倒数日</h2></div>
    <form class="stack" @submit.prevent="save('countdowns',{countdowns})">
      <p class="muted">在目标日期前 7 天和前 1 天提醒。</p>
      <div v-for="(item,index) in countdowns" :key="index" class="setting-date-row">
        <input v-model="item.name" type="text" required maxlength="80" :aria-label="'倒数日名称 ' + (index + 1)" placeholder="名称">
        <input v-model="item.date" type="date" required :aria-label="'目标日期 ' + (index + 1)">
        <button type="button" class="icon-button danger" aria-label="删除倒数日" @click="countdowns.splice(index,1)"><Trash2 :size="17" /></button>
      </div>
      <div class="button-row"><button type="button" class="button" :disabled="countdowns.length >= 30" @click="countdowns.push({name:'',date:''})"><Plus :size="16" />添加倒数日</button><button class="button" :disabled="busy.has('countdowns')">保存倒数日</button></div>
      <p v-if="state.countdowns" :class="statusClass('countdowns')" role="status">{{ state.countdowns.message }}</p>
    </form>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><Database :size="18" /></span><h2>存储用量</h2></div>
    <dl v-if="storage" class="usage-grid">
      <div><dt>数据库</dt><dd>{{ bytes(storage.databaseBytes) }}</dd></div><div><dt>照片</dt><dd>{{ bytes(storage.photoBytes) }}</dd></div>
      <div><dt>试验项目</dt><dd>{{ storage.projects }}</dd></div><div><dt>照片数量</dt><dd>{{ storage.photos }}</dd></div>
    </dl>
    <div><button class="button" :disabled="busy.has('storage')" @click="reap">清理残留照片</button></div>
    <p v-if="state.storage" :class="statusClass('storage')" role="status">{{ state.storage.message }}</p>
  </section>
  <section class="glass panel stack">
    <div class="heading-title"><span class="section-icon"><Laptop :size="18" /></span><h2>登录会话</h2></div>
    <div v-for="session in sessions" :key="session.id" class="session-row">
      <div><strong>{{ session.current ? '当前设备' : '其他设备' }}</strong>
        <p class="muted">{{ session.createdAt ? dateLabel(session.createdAt) : '旧版会话' }} · {{ session.ip || 'IP 未记录' }}</p>
        <p v-if="session.userAgent" class="muted session-agent">{{ session.userAgent }}</p></div>
      <button v-if="!session.current" class="button" :disabled="busy.has('sessions')" @click="revoke(session)">退出设备</button>
    </div>
    <p v-if="state.sessions" :class="statusClass('sessions')" role="status">{{ state.sessions.message }}</p>
  </section>
</template>
