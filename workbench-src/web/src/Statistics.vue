<script setup>
import { computed, onMounted, ref } from 'vue';
import { Activity, CheckCircle2, Clock, FlaskConical, TriangleAlert } from 'lucide-vue-next';
import { api } from './lib.js';

const data = ref(null);
const error = ref('');
const rate = computed(() => data.value?.totalTodos ? Math.round(data.value.completedTodos / data.value.totalTodos * 100) : 0);
const duration = computed(() => data.value?.averageDuration == null ? '—' : (data.value.averageDuration / 3_600_000).toLocaleString('zh-CN',{maximumFractionDigits:1}) + ' h');
async function load() {
  error.value = '';
  try { data.value = await api('/api/stats'); } catch (failure) { error.value = failure.message; }
}
onMounted(load);
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>试验统计</h1><p class="muted">以北京时间统计本月结项和当前在途状态。</p></div><a class="button" href="#/projects">查看试验</a></div>
    <div v-if="error" class="inline-feedback" role="alert">{{ error }}<button class="button" @click="load">重试</button></div>
    <p v-else-if="!data" class="muted" role="status">正在读取统计…</p>
    <template v-else>
      <div class="stat-grid">
        <div v-glass data-tilt class="glass panel stat-tile"><span><CheckCircle2 :size="19" />本月完成</span><strong>{{ data.completed }}</strong></div>
        <div v-glass data-tilt class="glass panel stat-tile"><span><FlaskConical :size="19" />进行中</span><strong>{{ data.running }}</strong></div>
        <div v-glass data-tilt class="glass panel stat-tile"><span><TriangleAlert :size="19" />异常项目</span><strong class="danger">{{ data.abnormal }}</strong></div>
        <div v-glass data-tilt class="glass panel stat-tile"><span><Clock :size="19" />平均试验时长</span><strong>{{ duration }}</strong></div>
      </div>
      <div class="dashboard-columns">
        <section class="glass panel stack">
          <h2>问题最多的项目</h2>
          <div v-if="!data.issueProjects.length" class="empty plain-empty"><Activity :size="22" /><strong>暂无问题记录</strong><a class="button" href="#/projects">查看试验</a></div>
          <a v-for="item in data.issueProjects" :key="item.id" :href="'#/projects/' + item.id" class="issue-bar">
            <span>{{ item.name }}</span>
            <strong>{{ item.count }}</strong>
            <progress :value="item.count" :max="data.issueProjects[0].count" :aria-label="item.name + '的问题数'" />
          </a>
        </section>
        <section class="glass panel stack">
          <h2>待办完成率</h2>
          <div class="stat-completion">
            <div class="status-ring" :style="{'--ring-value':rate + '%'}" role="img" :aria-label="'完成率 ' + rate + '%'"><strong>{{ rate }}%</strong></div>
            <p class="muted">完成 {{ data.completedTodos }} / {{ data.totalTodos }} 条</p>
          </div>
        </section>
      </div>
    </template>
  </section>
</template>
