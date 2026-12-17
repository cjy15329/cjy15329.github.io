<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ExternalLink, Newspaper, RefreshCw, Star } from 'lucide-vue-next';
import { api, dateLabel, newsLabels } from './lib.js';

const items = ref([]);
const category = ref('');
const source = ref('');
const starred = ref(false);
const unread = ref(false);
const origins = ref([]);
const updating = ref(new Set());
const loading = ref(true);
const refreshing = ref(false);
const feedback = ref('');
const failure = ref(false);
let request = 0;
const categoryRank = { ai: 0, github: 1, china: 2, solar: 3, interests: 4 };
const orderedItems = computed(() => [...items.value].sort((a, b) => (categoryRank[a.category] ?? 99) - (categoryRank[b.category] ?? 99)));
const hotRank = computed(() => { const map = new Map(); let n = 0; for (const item of orderedItems.value) if (item.sourceKey === 'aihot-hot') map.set(item.id, ++n); return map; });
async function load() {
  const current = ++request;
  loading.value = true;
  const query = new URLSearchParams();
  if (category.value) query.set('category', category.value);
  if (source.value) query.set('source', source.value);
  if (starred.value) query.set('starred', '1');
  if (unread.value) query.set('unread', '1');
  try {
    const rows = await api('/api/news?' + query);
    if (current === request) items.value = rows;
  }
  catch (error) {
    if (current !== request) return;
    feedback.value = error.message;
    failure.value = true;
  } finally { if (current === request) loading.value = false; }
}
async function refresh() {
  refreshing.value = true;
  failure.value = false;
  try {
    const { failed, succeeded } = await api('/api/news/refresh', { method: 'POST' });
    feedback.value = failed ? `${failed} 个数据源拉取失败，保留上次缓存。` : `已刷新 ${succeeded} 个数据源。`;
    failure.value = failed > 0;
    await Promise.all([load(), loadOrigins()]);
  } catch (error) {
    feedback.value = error.message;
    failure.value = true;
  } finally { refreshing.value = false; }
}
async function loadOrigins() {
  try { origins.value = await api('/api/news/origins'); }
  catch (error) { feedback.value = error.message; failure.value = true; }
}
async function update(item, body) {
  if (updating.value.has(item.id)) return;
  updating.value.add(item.id);
  try {
    const updated = await api('/api/news/' + item.id, { method: 'PATCH', body });
    const excluded = (unread.value && updated.readAt != null) || (starred.value && !updated.starred);
    items.value = excluded ? items.value.filter(row => row.id !== item.id)
      : items.value.map(row => row.id === item.id ? updated : row);
  } catch (error) { feedback.value = error.message; failure.value = true; }
  finally { updating.value.delete(item.id); }
}
function clearFilters() {
  category.value = '';
  source.value = '';
  unread.value = false;
  starred.value = false;
}
watch([category, source, starred, unread], load, { immediate: true });
onMounted(loadOrigins);
</script>

<template>
  <section class="stack">
    <div class="page-heading"><div><h1>资讯</h1><p class="muted">浏览定时抓取的资讯和更新。</p></div><a class="button" href="https://43.142.118.98/aihot.html" target="_blank" rel="noopener noreferrer">AI 热点榜</a><button class="button" :disabled="refreshing" @click="refresh"><RefreshCw :size="17" />{{ refreshing ? '刷新中…' : '刷新资讯' }}</button></div>
    <div class="filters" aria-label="资讯分类"><button class="filter" :aria-pressed="!category" @click="category = ''">全部</button><button v-for="(label, key) in newsLabels" :key="key" class="filter" :aria-pressed="category === key" @click="category = key">{{ label }}</button></div>
    <div class="filters article-filters" aria-label="资讯状态和来源">
      <button class="filter" :aria-pressed="unread" @click="unread = !unread">仅未读</button><button class="filter" :aria-pressed="starred" @click="starred = !starred">收藏</button>
      <label class="field origin-field"><span class="sr-only">筛选来源</span><select v-model="source"><option value="">全部来源</option><option v-for="origin in origins" :key="origin.id" :value="origin.id">{{ origin.name }}</option></select></label>
    </div>
    <p v-if="feedback" :class="failure ? 'warning' : 'muted'" role="status">{{ feedback }}</p>
    <p v-if="loading" class="muted" role="status">正在读取资讯…</p>
    <div v-else-if="!items.length" class="glass empty"><Newspaper :size="23" /><div><p>{{ category || source || starred || unread ? '没有符合筛选条件的资讯。' : '还没有同步资讯。' }}</p><button v-if="category || source || starred || unread" class="button" @click="clearFilters">清空筛选</button><a v-else href="#/settings/news" class="button">去配置资讯源</a></div></div>
    <div v-else class="glass panel news-list">
      <article v-for="item in orderedItems" :key="item.id" class="news-item" :class="{ 'news-read': item.readAt != null, 'hot-card': item.sourceKey === 'aihot-hot', 'hot-top': (hotRank.get(item.id) ?? 99) <= 3 }">
        <div v-if="item.sourceKey === 'aihot-hot'" class="hot-rank"><span class="hot-no">NO.</span><span class="hot-num">{{ String(hotRank.get(item.id)).padStart(2, '0') }}</span><span v-if="hotRank.get(item.id) <= 3" class="hot-badge">爆</span></div>
        <div class="news-body">
        <div class="news-meta"><span class="pill">{{ newsLabels[item.category] }}</span><span>{{ item.source }}</span><time>{{ dateLabel(item.publishedAt) }}</time></div>
        <h2><a :href="item.url" target="_blank" rel="noopener noreferrer" @click="item.readAt == null && update(item, { read: true })">{{ item.titleZh || item.title }} <ExternalLink :size="16" /></a></h2>
        <p v-if="item.summaryZh || item.summary">{{ item.summaryZh || item.summary }}</p>
        </div>
        <a v-if="item.image" class="news-thumb" :href="item.url" target="_blank" rel="noopener noreferrer"><img :src="item.image" alt="" loading="lazy" referrerpolicy="no-referrer"></a>
        <div class="button-row article-actions"><button class="button" :disabled="updating.has(item.id)" @click="update(item, { read: item.readAt == null })">{{ item.readAt == null ? '标为已读' : '标为未读' }}</button><button class="icon-button" :disabled="updating.has(item.id)" :aria-pressed="item.starred" :aria-label="item.starred ? '取消收藏' : '收藏'" @click="update(item, { starred: !item.starred })"><Star :size="18" :fill="item.starred ? 'currentColor' : 'none'" /></button></div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.hot-card { display: grid; grid-template-columns: 4.2rem 1fr; gap: 1rem; }
.hot-card .news-thumb { grid-column: 2; }
.hot-rank { display: flex; flex-direction: column; align-items: flex-start; gap: .15rem; padding-top: .2rem; }
.hot-no { font-size: .72rem; letter-spacing: .18em; color: var(--muted); font-weight: 700; }
.hot-num { font-size: 2rem; line-height: 1; font-weight: 800; color: var(--text, inherit); }
.hot-top .hot-num { color: #d92d20; font-size: 2.6rem; }
.hot-badge { background: #d92d20; color: #fff; border-radius: .35rem; padding: .05rem .45rem; font-size: .78rem; font-weight: 700; }
.news-thumb img { width: 100%; max-height: 16rem; object-fit: cover; border-radius: .8rem; display: block; }
.hot-card:not(.hot-top) .news-thumb img { max-height: 9rem; }
.hot-card p { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
@media (max-width: 560px) { .hot-card { grid-template-columns: 3.2rem 1fr; gap: .7rem; } .hot-num { font-size: 1.5rem; } .hot-top .hot-num { font-size: 1.9rem; } }
.article-filters { align-items: center; }
.origin-field { display: inline-grid; max-width: 15rem; }
.origin-field select { min-width: 0; }
.news-read h2 a { color: var(--muted); }
.article-actions { margin-top: .5rem; }
.article-actions button[aria-pressed="true"] { color: var(--warning); }
</style>
