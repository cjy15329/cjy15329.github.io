<script setup>
import { computed, ref } from 'vue';
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from 'lucide-vue-next';
const props = defineProps({ cities: { type: Array, required: true } });
const active = ref(0);
const city = computed(() => props.cities[active.value]?.city ?? '');
const reading = computed(() => props.cities[active.value]?.reading ?? null);
function icon(type) {
  if (!type) return Cloud;
  if (type.includes('雷')) return CloudLightning;
  if (type.includes('雪')) return CloudSnow;
  if (type.includes('雨')) return CloudRain;
  if (type.includes('雾')) return CloudFog;
  if (type === '晴') return Sun;
  if (type.includes('晴')) return CloudSun;
  return Cloud;
}
const range = computed(() => {
  const days = props.reading?.forecast ?? [];
  const lows = days.map(d => d.low).filter(v => v != null);
  const highs = days.map(d => d.high).filter(v => v != null);
  return { min: Math.min(...lows, 0), max: Math.max(...highs, 1) };
});
function bar(day) {
  const { min, max } = range.value; const span = Math.max(max - min, 1);
  return { left: ((day.low - min) / span * 100) + '%', width: (Math.max(day.high - day.low, 1) / span * 100) + '%' };
}
const weekShort = w => w?.replace('星期', '周') ?? '';
</script>

<template>
  <section class="weather-ios" :aria-label="city + '天气'">
    <template v-if="reading">
      <div class="w-head">
        <div class="w-toggle"><button v-for="(c, i) in cities" :key="c.city" :class="{ on: i === active }" @click="active = i">{{ c.city }}</button></div>
        <div class="w-city">{{ city }}</div>
        <div class="w-temp">{{ Math.round(reading.value) }}°</div>
        <div class="w-cond">{{ reading.condition || reading.detail }}<span v-if="reading.feels != null"> · 体感 {{ reading.feels }}°</span></div>
        <div v-if="reading.forecast?.length" class="w-hilo">最高 {{ reading.forecast[0].high }}° · 最低 {{ reading.forecast[0].low }}°</div>
      </div>
      <div v-if="reading.hourly?.length" class="w-panel">
        <div class="w-hours">
          <div v-for="(h, i) in reading.hourly" :key="i" class="w-hour">
            <span>{{ i === 0 ? '现在' : h.hour + '时' }}</span>
            <component :is="icon(h.type)" :size="22" />
            <b>{{ h.temp }}°</b>
          </div>
        </div>
      </div>
      <div v-if="reading.forecast?.length" class="w-panel">
        <div class="w-panel-title">每日天气预报</div>
        <div v-for="(day, i) in reading.forecast" :key="day.date + day.week" class="w-day">
          <span class="w-week">{{ i === 0 ? '今天' : weekShort(day.week) }}</span>
          <span class="w-icon"><component :is="icon(day.type)" :size="20" /><small v-if="day.precip">{{ day.precip }}%</small></span>
          <span class="w-low">{{ day.low }}°</span>
          <span class="w-bar"><i :style="bar(day)"></i></span>
          <span class="w-high">{{ day.high }}°</span>
        </div>
      </div>
    </template>
    <div v-else class="w-head"><div class="w-city">{{ city }}</div><div class="w-cond">天气暂不可用</div></div>
  </section>
</template>

<style scoped>
.weather-ios { border-radius: 22px; padding: 22px 18px 16px; color: #173a5e; grid-column: 1 / -1; background: linear-gradient(180deg, #bfe0f7 0%, #d9eefb 55%, #e8f5fd 100%); color: #173a5e; box-shadow: 0 10px 28px rgba(90,150,210,.25); }
.w-head { text-align: center; margin-bottom: 16px; }
.w-city { font-size: 26px; font-weight: 600; }
.w-temp { font-size: 84px; font-weight: 200; line-height: 1.05; }
.w-cond { font-size: 16px; font-weight: 600; }
.w-hilo { font-size: 15px; margin-top: 2px; }
.w-panel { background: rgba(255,255,255,.55); border-radius: 16px; padding: 14px 16px; margin-bottom: 12px; backdrop-filter: blur(8px); }
.w-hours { display: flex; justify-content: space-between; gap: 6px; overflow-x: auto; }
.w-hour { display: flex; flex-direction: column; align-items: center; gap: 7px; font-size: 14px; min-width: 40px; }
.w-hour b { font-size: 17px; }
.w-panel-title { font-size: 13px; color: rgba(23,58,94,.6); padding-bottom: 8px; border-bottom: 1px solid rgba(23,58,94,.14); margin-bottom: 4px; }
.w-day { display: grid; min-width: 0; grid-template-columns: 52px 44px 34px minmax(0,1fr) 34px; align-items: center; gap: 8px; padding: 9px 0; border-bottom: 1px solid rgba(23,58,94,.1); font-size: 17px; }
.w-day:last-child { border-bottom: 0; }
.w-icon { display: flex; flex-direction: column; align-items: center; }
.w-icon small { color: #1b8fc4; font-size: 12px; font-weight: 700; }
.w-low { color: rgba(23,58,94,.55); text-align: right; }
.w-high { text-align: right; }
.w-bar { position: relative; min-width: 0; overflow: hidden; height: 5px; border-radius: 3px; background: rgba(23,58,94,.18); }
.w-bar i { position: absolute; top: 0; height: 100%; border-radius: 3px; background: linear-gradient(90deg, #5fd0e8, #7ee2c8); }
.w-toggle { display: inline-flex; background: rgba(255,255,255,.6); border-radius: 999px; padding: 3px; margin-bottom: 10px; }
.w-toggle button { border: 0; background: transparent; padding: 6px 16px; border-radius: 999px; font-size: 14px; color: #3d6a94; cursor: pointer; }
.w-toggle button.on { background: #fff; color: #173a5e; font-weight: 700; box-shadow: 0 1px 5px rgba(90,150,210,.35); }
</style>
