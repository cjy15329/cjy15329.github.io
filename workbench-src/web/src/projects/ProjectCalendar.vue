<script setup>
import {CalendarDays, ChevronLeft, ChevronRight} from 'lucide-vue-next'
import {computed} from 'vue'
import {projectTypeStyle, shanghaiMonth} from './project-meta.js'

const props = defineProps({projects: {type: Array, required: true}})
const month = defineModel({type: String, required: true})
const dayMs = 86_400_000
const zoneOffset = 8 * 3_600_000
const localDay = (timestamp) => Math.floor((timestamp + zoneOffset) / dayMs)
const dayStamp = (day) => new Date(day * dayMs).toISOString().slice(0, 10)
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const today = localDay(Date.now())
const start = computed(() => new Date(month.value + '-01T00:00:00Z'))

function shiftMonth(amount) {
  const next = new Date(start.value)
  next.setUTCMonth(next.getUTCMonth() + amount)
  month.value = next.toISOString().slice(0, 7)
}

const weeks = computed(() => {
  const firstDay = Math.floor(Number(start.value) / dayMs)
  const weekday = (start.value.getUTCDay() + 6) % 7
  const finalDate = new Date(start.value)
  finalDate.setUTCMonth(finalDate.getUTCMonth() + 1)
  const lastDay = Math.floor(Number(finalDate) / dayMs) - 1
  const days = lastDay - firstDay + 1
  const scheduled = props.projects
    .filter(project => project.plannedStart != null || project.plannedEnd != null)
    .map(project => ({
      project,
      from: localDay(project.plannedStart ?? project.plannedEnd),
      until: localDay(project.plannedEnd ?? project.plannedStart),
    }))
    .filter(item => item.from <= lastDay && item.until >= firstDay)
    .sort((a, b) => a.from - b.from || b.until - a.until)

  return Array.from({length: Math.ceil((weekday + days) / 7)}, (_, weekIndex) => {
    const weekStart = firstDay - weekday + 7 * weekIndex
    const dates = Array.from({length: 7}, (_, index) => {
      const day = weekStart + index
      const stamp = dayStamp(day)
      return {day, stamp, number: Number(stamp.slice(-2)), outside: day < firstDay || day > lastDay}
    })
    const lanes = []
    const spans = []
    for (const item of scheduled) {
      const from = Math.max(item.from, weekStart, firstDay) - weekStart
      const until = Math.min(item.until, weekStart + 6, lastDay) - weekStart
      if (from > until) continue
      let lane = lanes.findIndex(end => end < from)
      if (lane < 0) lane = lanes.length
      lanes[lane] = until
      spans.push({project: item.project, from, until, lane})
    }
    return {dates, spans, lanes: lanes.length}
  })
})

const hasEvents = computed(() => weeks.value.some(week => week.spans.length))
</script>

<template>
  <section class="glass panel project-calendar" aria-labelledby="project-calendar-heading">
    <div class="section-heading calendar-header">
      <h2 id="project-calendar-heading">{{ month.slice(0, 4) }} 年 {{ Number(month.slice(5)) }} 月</h2>
      <div class="button-row">
        <button class="button icon-button" type="button" aria-label="上个月" @click="shiftMonth(-1)"><ChevronLeft :size="19" aria-hidden="true" /></button>
        <button class="button" type="button" @click="month = shanghaiMonth()">本月</button>
        <button class="button icon-button" type="button" aria-label="下个月" @click="shiftMonth(1)"><ChevronRight :size="19" aria-hidden="true" /></button>
      </div>
    </div>
    <div class="calendar-weekdays" aria-hidden="true"><span v-for="day in weekdays" :key="day">{{ day }}</span></div>
    <div v-for="week in weeks" :key="week.dates[0].day" class="calendar-week" :style="{gridTemplateRows: `31px repeat(${Math.max(1, week.lanes)}, minmax(27px, auto))`}">
      <time
        v-for="(date, column) in week.dates" :key="date.day" :datetime="date.stamp" class="calendar-day"
        :class="{outside: date.outside, today: date.day === today}" :style="{gridColumn: column + 1}"
      ><span>{{ date.number }}</span></time>
      <a
        v-for="span in week.spans" :key="span.project.id" class="calendar-project" :href="`#/projects/${span.project.id}`"
        :style="{...projectTypeStyle(span.project.type), gridColumn: `${span.from + 1} / ${span.until + 2}`, gridRow: span.lane + 2}"
      >{{ span.project.name }}</a>
    </div>
    <div v-if="!hasEvents" class="empty calendar-empty">
      <CalendarDays :size="25" aria-hidden="true" /><p>本月暂无符合条件的试验排期。</p><a class="button" href="#/projects/new">新建试验</a>
    </div>
  </section>
</template>

<style scoped>
.project-calendar { min-width: 0; }
.calendar-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.calendar-header h2 { margin: 0; font-size: 1.25rem; font-weight: 700; }
.calendar-weekdays, .calendar-week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.calendar-weekdays { color: var(--muted); text-align: center; font-size: .84rem; padding-bottom: 8px; }
.calendar-week { position: relative; border-left: 1px solid var(--line); border-top: 1px solid var(--line); min-height: 63px; padding-bottom: 4px; }
.calendar-week:last-of-type { border-bottom: 1px solid var(--line); }
.calendar-day { grid-row: 1 / -1; min-width: 0; border-right: 1px solid var(--line); padding: .25rem .35rem; color: var(--text); font-variant-numeric: tabular-nums; font-size: .85rem; }
.calendar-day.outside { color: var(--muted); background: var(--surface-hover); }
.calendar-day.today span { background: var(--accent); color: var(--primary-ink); border-radius: 999px; padding: .15rem .34rem; }
.calendar-project { align-self: start; min-width: 0; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; z-index: 1; margin: 1px 2px; padding: 4px 6px; border-radius: 5px; border-left: 3px solid var(--project-color); background: color-mix(in srgb, var(--project-color) 19%, var(--surface)); color: var(--text); font-size: .79rem; }
.calendar-project:hover { background: color-mix(in srgb, var(--project-color) 31%, var(--surface)); }
.calendar-empty { flex-wrap: wrap; padding-bottom: 0; }
.calendar-empty > svg { color: var(--accent); }
@media (max-width: 430px) { .calendar-project { font-size: .74rem; padding-inline: 3px; } }
</style>
