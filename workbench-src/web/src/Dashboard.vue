<script setup>
import { computed, onMounted, ref } from 'vue';
import { Bell, CalendarDays, ChartNoAxesColumn, ChevronRight, CircleCheck, ClipboardList, CloudSun, FlaskConical, Hourglass, Newspaper, Plus, Timer, TriangleAlert } from 'lucide-vue-next';
import ProjectCard from './projects/ProjectCard.vue';
import WeatherCard from './WeatherCard.vue';
import { isActive, isOverdue, projectTypeStyle, remainingTime } from './projects/project-meta.js';
import { api, dateLabel, dueToday, newsLabels } from './lib.js';

const props = defineProps({ now: { type: Number, required: true }, unread: { type: Number, default: 0 }, settings:{type:Object,default:()=>({})} });
const projects = ref([]);
const todos = ref([]);
const news = ref([]);
const readings = ref({});
const errors = ref([]);
const loading = ref(true);
function rank(project) {
  if (isOverdue(project, props.now)) return 0;
  return project.status === 'abnormal' ? 1 : 2;
}
const active = computed(() => projects.value.filter(isActive).sort((a,b) =>
  rank(a) - rank(b) || (a.plannedEnd ?? Infinity) - (b.plannedEnd ?? Infinity) || a.id - b.id,
));
const abnormal = computed(() => active.value.filter(item => item.status === 'abnormal').length);
const overdue = computed(() => active.value.filter(item => isOverdue(item, props.now)).length);
const nextEnd = computed(() => active.value
  .filter(item => item.plannedEnd > props.now)
  .reduce((soonest,item) => Math.min(soonest,item.plannedEnd), Infinity));
const dateKey = value => new Date(value + 28_800_000).toISOString().slice(0,10);
const todayKey = computed(() => dateKey(props.now));
const plan = computed(() => projects.value.flatMap(project => {
  if (project.status === 'cancelled') return [];
  const events = [['计划开始',project.plannedStart],['计划结束',project.plannedEnd]]
    .filter(([,date]) => date != null && dateKey(date) === todayKey.value);
  return events.length ? [{ project, events }] : [];
}).sort((a,b) => a.events[0][1] - b.events[0][1]));
const inspections = computed(() => active.value.filter(item => item.nextInspectionAt != null && dateKey(item.nextInspectionAt) <= todayKey.value).length);
const ringStyle = computed(() => {
  const total = active.value.length;
  const abnormalLive = active.value.filter(item => item.status === 'abnormal' && !isOverdue(item, props.now)).length;
  return {
    '--overdue-slice': (total ? overdue.value / total * 100 : 0) + '%',
    '--abnormal-slice': (total ? (overdue.value + abnormalLive) / total * 100 : 0) + '%',
    '--active-slice': total ? '100%' : '0%',
  };
});
const counts = computed(() => (props.settings.countdowns ?? [])
  .filter(item => item.date >= todayKey.value).sort((a,b) => a.date.localeCompare(b.date)).slice(0,3));
function daysUntil(date) {
  return Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(todayKey.value + 'T00:00:00Z')) / 86_400_000);
}
const today = computed(() => todos.value.filter(todo => dueToday(todo, props.now)).sort((a, b) => a.dueAt - b.dueAt));
const recent = computed(() => news.value.slice(0, 4));
const nextEndName = computed(() => active.value.filter(item => item.plannedEnd > props.now).sort((a,b) => a.plannedEnd - b.plannedEnd)[0]?.name ?? '');

async function load() {
  api('/api/dashboard/readings').then(value => { readings.value = value; }).catch(() => setTimeout(() => api('/api/dashboard/readings').then(v => { readings.value = v; }).catch(() => {}), 3000));
  loading.value = true;
  errors.value = [];
  const inputs = [
    [projects, '/api/projects', '试验'],
    [todos, '/api/todos', '待办'],
    [news, '/api/news?unread=1', '资讯'],
  ];
  await Promise.all(inputs.map(async ([source, path, name]) => {
    try { source.value = await api(path); }
    catch { errors.value.push(name); }
  }));
  loading.value = false;
}
onMounted(load);
</script>

<template>
  <div class="dashboard">
    <section v-glass data-tilt class="cockpit glass">
      <div class="hero-content depth">
        <span class="hero-eyebrow"><i></i>可靠性实验室 · 总览</span>
        <h1>工作台总览</h1>
        <p class="hero-sub">试验进度、异常与巡检，一眼看清。</p>
        <div class="button-row">
          <a class="primary" href="#/projects/new"><Plus :size="19" />新建试验</a>
          <a class="button hero-secondary" href="#/todos/new"><ClipboardList :size="18" />新建待办</a>
        </div>
      </div>
      <div class="kpi-strip depth-raised">
        <a class="kpi" href="#/projects"><span class="kpi-label"><FlaskConical :size="15" />进行中试验</span><strong>{{ active.length }}</strong><small>{{ overdue ? overdue + ' 项已超时' : '全部在计划内' }}</small></a>
        <a class="kpi" :class="{ 'kpi-alert': abnormal > 0 }" href="#/projects"><span class="kpi-label"><TriangleAlert :size="15" />异常项目</span><strong>{{ abnormal }}</strong><small>{{ abnormal ? '点开立即处理' : '无异常，放心' }}</small></a>
        <a class="kpi" href="#/projects"><span class="kpi-label"><Timer :size="15" />今日待巡检</span><strong>{{ inspections }}</strong><small>{{ inspections ? '今天要看的试验' : '今天不用巡检' }}</small></a>
        <a class="kpi" href="#/projects"><span class="kpi-label"><Hourglass :size="15" />最近结束</span><strong class="kpi-time">{{ Number.isFinite(nextEnd) ? remainingTime(nextEnd, now) : '—' }}</strong><small>{{ nextEndName || '暂无进行中试验' }}</small></a>
        <a class="kpi kpi-link" href="#/statistics"><span class="kpi-label"><ChartNoAxesColumn :size="15" />试验统计</span><strong>→</strong><small>查看全部数据</small></a>
      </div>
    </section>
    <div v-if="errors.length" class="inline-feedback" role="alert">{{ errors.join('、') }}加载失败。<button class="button" @click="load">重试</button></div>
    <section class="glass panel today-plan" aria-labelledby="today-plan-title">
      <div class="section-heading">
        <div class="heading-title"><span class="section-icon"><CalendarDays :size="18" /></span><h2 id="today-plan-title">今日计划</h2></div>
        <a class="subtle-link" href="#/projects">查看试验计划<ChevronRight :size="15" /></a>
      </div>
      <div v-if="!plan.length" class="empty plan-empty-state"><span class="empty-icon"><CalendarDays :size="22" /></span><div><strong>今天没有要开始或结束的试验</strong><p>安排好的试验会自动出现在这里，也可以先新建一个排上。</p></div><a class="button" href="#/projects/new">新建试验</a></div>
      <div v-else class="plan-list">
        <a v-for="{project,events} in plan" :key="project.id" :style="projectTypeStyle(project.type)" :href="'#/projects/' + project.id" class="plan-entry">
          <strong>{{ project.name }}</strong><span v-for="[name,time] in events" :key="name">{{ name }} {{ dateLabel(time,{hour:'2-digit',minute:'2-digit'}) }}</span>
        </a>
      </div>
    </section>
    <section class="active-lane" aria-labelledby="active-title">
      <div class="section-heading">
        <div class="heading-title"><span class="section-icon"><FlaskConical :size="19" /></span><h2 id="active-title">进行中的试验</h2><span class="numeric-tag">{{ active.length }}</span></div>
        <a class="subtle-link" href="#/projects">全部试验<ChevronRight :size="15" /></a>
      </div>
      <p v-if="loading" class="muted" role="status">正在读取试验…</p>
      <div v-else-if="active.length" class="active-grid">
        <ProjectCard v-for="project in active" :key="project.id" :project="project" :now="now" />
      </div>
      <div v-else v-glass class="glass empty dashboard-empty">
        <span class="empty-icon"><FlaskConical :size="24" /></span>
        <div><strong>当前没有进行中的试验</strong><p>温箱都闲着呢，新建一个试验开始排期吧。</p></div><a class="button" href="#/projects/new">新建试验</a>
      </div>
    </section>
    <div class="dashboard-columns">
      <section class="glass panel dashboard-panel todo-panel" aria-labelledby="today-title">
        <div class="section-heading">
          <div class="heading-title"><span class="section-icon"><ClipboardList :size="18" /></span><h2 id="today-title">今日待办</h2></div>
          <a class="subtle-link" href="#/todos">查看全部<ChevronRight :size="15" /></a>
        </div>
        <div v-if="!today.length" class="dashboard-placeholder muted"><CircleCheck :size="19" /><span>今天暂无待办，都处理完了</span><a class="button" href="#/todos/new">新建待办</a></div>
        <ul v-else class="compact-list">
          <li v-for="todo in today.slice(0, 4)" :key="todo.id">
            <a href="#/todos"><span class="todo-indicator" :class="todo.dueAt < now ? 'overdue' : ''"></span><span>{{ todo.title }}<small>{{ todo.tag }}</small></span><time :class="{ danger: todo.dueAt < now }">{{ todo.dueAt < now ? '逾期 · ' : '' }}{{ dateLabel(todo.dueAt) }}</time></a>
          </li>
        </ul>
      </section>
      <section v-glass data-tilt class="glass panel dashboard-panel news-panel" aria-labelledby="headlines-title">
        <div class="section-heading">
          <div class="heading-title"><span class="section-icon"><Newspaper :size="18" /></span><h2 id="headlines-title">资讯头条</h2></div>
          <a class="subtle-link" href="#/news">更多资讯<ChevronRight :size="15" /></a>
        </div>
        <div v-if="!recent.length" class="dashboard-placeholder muted"><Newspaper :size="19" /><span>暂无未读资讯</span><a class="button" href="#/settings/news">去配置资讯源</a></div>
        <ul v-else class="compact-list">
          <li v-for="item in recent" :key="item.id"><a :href="item.url" target="_blank" rel="noopener noreferrer"><span>{{ item.titleZh || item.title }}<small>{{ newsLabels[item.category] }} · {{ item.source }}</small></span><ChevronRight class="muted" :size="16" /></a></li>
        </ul>
      </section>
    </div>
    <div class="dashboard-extras">
      <WeatherCard :cities="[{ city: '无锡 · 滨湖区', reading: readings.weather }, { city: '上饶 · 广信区', reading: readings.weather2 }]" />
      <section class="glass panel countdown-card">
        <div class="section-heading"><h2>倒数日</h2><a class="subtle-link" href="#/settings">管理</a></div>
        <ul v-if="counts.length"><li v-for="item in counts" :key="item.id"><span>{{ item.name }}</span><strong>{{ daysUntil(item.date) === 0 ? '今天' : daysUntil(item.date) + ' 天' }}</strong></li></ul>
        <div v-else class="dashboard-placeholder muted"><CalendarDays :size="18" />暂无近期倒数日<a class="button" href="#/settings">添加倒数日</a></div>
      </section>
    </div>
    <a class="glass notification-shortcut" href="#/notifications">
      <span class="section-icon"><Bell :size="18" /></span>
      <span><strong>通知中心</strong><small>{{ unread ? `${unread} 条未读通知` : '暂无未读通知' }}</small></span>
      <ChevronRight :size="18" />
    </a>
  </div>
</template>
