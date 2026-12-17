<script setup>
import {Box, ChevronRight, ClipboardCheck, FlaskConical} from 'lucide-vue-next'
import {computed} from 'vue'
import {dateLabel} from '../lib.js'
import {inspectionDue, inspectionHref, isActive, isOverdue, progressPercent, projectTypeStyle, remainingTime, statusLabels} from './project-meta.js'

const props = defineProps({
  project: {type: Object, required: true},
  now: {type: Number, required: true},
})
const active = computed(() => isActive(props.project))
const overdue = computed(() => isOverdue(props.project, props.now))
const progress = computed(() => progressPercent(props.project, props.now))
const samples = computed(() => props.project.samples ?? [])
const due = computed(() => inspectionDue(props.project, props.now))
</script>

<template>
  <article
    v-glass
    data-tilt="true"
    class="glass project-card"
    :class="{'project-card--overdue': overdue}"
    :style="projectTypeStyle(project.type)"
  >
    <div class="project-card-top">
      <span class="project-card-icon"><FlaskConical :size="20" aria-hidden="true" /></span>
      <span class="project-state" :data-status="overdue ? 'overdue' : project.status">
        {{ overdue ? '已超时' : statusLabels[project.status] }}
      </span>
      <ChevronRight class="project-card-arrow" :size="17" aria-hidden="true" />
    </div>
    <div class="project-card-name depth">
      <h3><a class="project-card-link" :href="`#/projects/${project.id}`">{{ project.name }}</a></h3>
      <p>{{ project.type }}<template v-if="project.condition"> · {{ project.condition }}</template></p>
    </div>
    <div class="project-card-samples">
      <div class="project-card-samples-label"><Box :size="15" aria-hidden="true" /> {{ samples.length ? `共 ${samples.length} 台` : '无样品' }}</div>
      <ul v-if="samples.length">
        <li v-for="sample in samples.slice(0, 2)" :key="sample.id ?? sample.sn">
          <span>{{ sample.model }}</span><span>{{ sample.sn }}</span>
        </li>
      </ul>
    </div>
    <div v-if="active" class="project-card-timer depth-raised">
      <div class="project-card-timer-line">
        <time>{{ remainingTime(project.plannedEnd, now) }}</time>
        <span>{{ overdue ? '超时' : '剩余' }} · {{ progress }}%</span>
      </div>
      <progress :value="progress" max="100" aria-label="试验进度" />
    </div>
    <div v-else class="project-card-date">
      <span>{{ project.actualEnd != null ? '实际结束' : '计划结束' }}</span>
      <time>{{ dateLabel(project.actualEnd ?? project.plannedEnd) }}</time>
    </div>
    <footer v-if="active" class="project-card-inspection">
      <span v-if="project.nextInspectionAt != null" :class="{warning: due}">
        {{ due ? '巡检已到期' : `下次巡检 ${dateLabel(project.nextInspectionAt)}` }}
      </span>
      <a class="button project-inspection-link" :href="inspectionHref(project)"><ClipboardCheck :size="16" aria-hidden="true" /> 记巡检</a>
    </footer>
  </article>
</template>

<style scoped>
.project-card {
  display: grid;
  align-content: start;
  align-items: start;
  gap: 13px;
  min-width: 0;
  padding: 21px;
  border-radius: 23px;
  color: var(--text);
  text-decoration: none;
  --project-progress: var(--project-color);
}
.project-card--overdue {
  --project-progress: var(--danger);
  --glass-fill: linear-gradient(150deg, color-mix(in srgb, var(--danger) 15%, var(--glass-top)), color-mix(in srgb, var(--danger) 5%, var(--glass-bottom)));
}
.project-card-top { display: flex; gap: 9px; align-items: center; }
.project-card-icon {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  margin-right: auto;
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--project-color);
  background: color-mix(in srgb, var(--project-color) 13%, transparent);
}
.project-card-arrow { color: var(--muted); }
.project-state { display: inline-flex; gap: 6px; align-items: center; font-size: .83rem; color: var(--muted); }
.project-state::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--project-color); }
.project-state[data-status="running"] { color: var(--project-color); }
.project-state[data-status="abnormal"], .project-state[data-status="overdue"] { color: var(--danger); }
.project-state[data-status="completed"] { color: var(--success); }
.project-state:is([data-status="abnormal"], [data-status="overdue"], [data-status="completed"])::before { background: currentColor; }
.project-card-name { min-width: 0; }
.project-card-name h3 { font-size: 1.13rem; line-height: 1.4; margin: 0 0 5px; overflow-wrap: anywhere; }
.project-card-link { color: inherit; }
.project-card-link:hover { text-decoration: underline; text-underline-offset: .16em; }
.project-card-name p, .project-card-samples { color: var(--muted); margin: 0; font-size: .87rem; overflow-wrap: anywhere; }
.project-card-samples { display: grid; gap: 3px; }
.project-card-samples-label { display: flex; gap: 7px; align-items: center; }
.project-card-samples svg { flex: none; }
.project-card-samples ul { list-style: none; margin: 0; padding: 0; }
.project-card-samples li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; overflow-wrap: anywhere; }
.project-card-samples li span:first-child { color: var(--text); }
.project-card-timer, .project-card-date { border-top: 1px solid var(--line); padding-top: 11px; }
.project-card-timer-line, .project-card-date { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.project-card-timer time {
  color: var(--project-progress);
  font-size: 1.3rem;
  line-height: 1.25;
  font-weight: 600;
}
.project-card-timer span, .project-card-date { color: var(--muted); font-size: .8rem; }
.project-card-date time { color: var(--text); }
.project-card-inspection { display: flex; align-items: center; gap: 5px 9px; flex-wrap: wrap; justify-content: space-between; color: var(--muted); font-size: .82rem; }
.project-inspection-link { margin-left: auto; }
progress { width: 100%; height: 5px; border: 0; border-radius: 9px; overflow: hidden; margin-top: 8px; vertical-align: middle; background: var(--line); }
progress::-webkit-progress-bar { background: var(--line); }
progress::-webkit-progress-value { background: var(--project-progress); border-radius: 9px; }
progress::-moz-progress-bar { background: var(--project-progress); border-radius: 9px; }
</style>
