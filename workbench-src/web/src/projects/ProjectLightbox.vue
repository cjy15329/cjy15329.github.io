<script setup>
import {ChevronLeft, ChevronRight, Download, Trash2, X, ZoomIn, ZoomOut} from 'lucide-vue-next'
import {computed, onMounted, ref, watch} from 'vue'
import {api, dateLabel} from '../lib.js'
import {confirmAction} from '../confirm.js'
import {timelineLabels} from './project-meta.js'

const props = defineProps({project: {type: Object, required: true}, initialId: {type: [String, Number], required: true}})
const emit = defineEmits(['close', 'changed'])
const dialog = ref(null)
const view = ref(null)
const currentId = ref(props.initialId)
const zoom = ref(1)
const offset = ref({x: 0, y: 0})
const busy = ref(false)
const error = ref('')
const pointers = new Map()
let pinchStart = null
const photos = computed(() => props.project.photos ?? [])
const index = computed(() => photos.value.findIndex(photo => photo.id === currentId.value))
const photo = computed(() => photos.value[index.value])
const entry = computed(() => props.project.timeline?.find(row => row.id === photo.value?.entryId))
const imageStyle = computed(() => ({transform: `translate(${offset.value.x}px, ${offset.value.y}px) scale(${zoom.value})`}))

onMounted(() => dialog.value.showModal())
watch(currentId, () => { error.value = ''; changeZoom(1) })

function step(direction) {
  const count = photos.value.length
  if (count < 2) return
  currentId.value = photos.value[(index.value + direction + count) % count].id
}

function changeZoom(value) {
  zoom.value = Math.max(1, Math.min(5, value))
  if (zoom.value === 1) offset.value = {x: 0, y: 0}
}

function handleKey(event) {
  if (event.key === 'ArrowLeft') step(-1)
  if (event.key === 'ArrowRight') step(1)
}

function distance() {
  const [first, second] = pointers.values()
  return Math.hypot(first.x - second.x, first.y - second.y)
}

function beginPointer(event) {
  if (event.button !== 0) return
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
  if (pointers.size === 2) pinchStart = {distance: Math.max(1, distance()), zoom: zoom.value}
  if (zoom.value > 1 || event.pointerType === 'touch') view.value.setPointerCapture(event.pointerId)
}

function movePointer(event) {
  const last = pointers.get(event.pointerId)
  if (!last) return
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
  if (pointers.size === 2 && pinchStart) {
    changeZoom(pinchStart.zoom * distance() / pinchStart.distance)
  } else if (pointers.size === 1 && zoom.value > 1) {
    const limitX = view.value.clientWidth * (zoom.value - 1) / 2
    const limitY = view.value.clientHeight * (zoom.value - 1) / 2
    offset.value = {
      x: Math.max(-limitX, Math.min(limitX, offset.value.x + event.clientX - last.x)),
      y: Math.max(-limitY, Math.min(limitY, offset.value.y + event.clientY - last.y)),
    }
  }
}

function endPointer(event) {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinchStart = null
}

async function remove() {
  const selected = photo.value
  if (busy.value || !selected || !await confirmAction({
    title: '删除照片', message: `从项目中删除「${selected.fileName}」？`, confirmLabel: '删除照片', danger: true,
  })) return
  const next = photos.value[index.value + 1] ?? photos.value[index.value - 1]
  error.value = ''
  busy.value = true
  try {
    const result = await api(`/api/projects/${props.project.id}/photos/${selected.id}`, {method: 'DELETE'})
    if (next) currentId.value = next.id
    emit('changed', result)
    if (!next) emit('close')
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="project-lightbox" aria-labelledby="project-lightbox-heading" @cancel.prevent="emit('close')" @keydown="handleKey">
      <div v-if="photo" class="project-lightbox-layout">
        <header class="project-lightbox-bar glass">
          <div class="project-lightbox-caption">
            <h2 id="project-lightbox-heading">{{ photo.fileName }}</h2>
            <p>{{ index + 1 }} / {{ photos.length }} · 上传 {{ dateLabel(photo.createdAt) }}</p>
          </div>
          <button type="button" class="button icon-button" aria-label="关闭照片灯箱" autofocus @click="emit('close')"><X :size="23" aria-hidden="true" /></button>
        </header>
        <div class="project-lightbox-stage">
          <div
            ref="view" class="project-lightbox-view" :data-zoomed="zoom > 1"
            @wheel.prevent="changeZoom(zoom * Math.exp(-$event.deltaY / 700))"
            @pointerdown="beginPointer" @pointermove="movePointer" @pointerup="endPointer"
            @pointercancel="endPointer" @pointerleave="endPointer" @lostpointercapture="endPointer"
          >
            <img :key="photo.id" :src="photo.previewUrl || photo.originalUrl" :alt="photo.fileName" :style="imageStyle" draggable="false" />
          </div>
          <button v-if="photos.length > 1" class="glass button icon-button lightbox-prev" type="button" aria-label="上一张照片" @click="step(-1)"><ChevronLeft :size="25" aria-hidden="true" /></button>
          <button v-if="photos.length > 1" class="glass button icon-button lightbox-next" type="button" aria-label="下一张照片" @click="step(1)"><ChevronRight :size="25" aria-hidden="true" /></button>
        </div>
        <footer class="project-lightbox-footer glass">
          <p v-if="entry" class="project-lightbox-record">{{ timelineLabels[entry.type] }} · {{ dateLabel(entry.timestamp) }} <span v-if="entry.content">{{ entry.content }}</span></p>
          <p v-if="error" class="danger" role="alert">{{ error }}</p>
          <div class="button-row">
            <button class="button icon-button" type="button" aria-label="缩小照片" :disabled="zoom <= 1" @click="changeZoom(zoom / 1.35)"><ZoomOut :size="18" aria-hidden="true" /></button>
            <button class="button icon-button" type="button" aria-label="放大照片" :disabled="zoom >= 5" @click="changeZoom(zoom * 1.35)"><ZoomIn :size="18" aria-hidden="true" /></button>
            <a class="button" :href="`${photo.originalUrl}?download=1`" :download="photo.fileName"><Download :size="16" aria-hidden="true" /> 下载原图</a>
            <button class="button danger" type="button" :disabled="busy" @click="remove"><Trash2 :size="16" aria-hidden="true" /> 删除照片</button>
          </div>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.project-lightbox { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; color: var(--text); }
.project-lightbox::backdrop { background: rgb(5 7 12 / 88%); backdrop-filter: blur(10px); }
.project-lightbox-layout { display: grid; gap: .65rem; height: 100%; grid-template-rows: auto minmax(0, 1fr) auto; padding: max(.75rem, env(safe-area-inset-top)) max(.75rem, env(safe-area-inset-right)) max(.75rem, env(safe-area-inset-bottom)) max(.75rem, env(safe-area-inset-left)); }
.project-lightbox-bar, .project-lightbox-footer { border-radius: 14px; padding: .65rem .85rem; --glass-fill: var(--surface); }
.project-lightbox-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.project-lightbox-caption { min-width: 0; }
.project-lightbox-caption h2 { font-size: 1rem; margin: 0; overflow-wrap: anywhere; }
.project-lightbox-caption p, .project-lightbox-footer p { margin: .25rem 0 0; font-size: .85rem; color: var(--muted); }
.project-lightbox-footer p.danger { color: var(--danger); }
.project-lightbox-footer .button-row { margin-top: .4rem; }
.project-lightbox-record { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project-lightbox-record span { margin-left: .65em; color: var(--text); }
.project-lightbox-stage { position: relative; min-height: 0; }
.project-lightbox-view { position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; touch-action: none; }
.project-lightbox-view[data-zoomed="true"] { cursor: move; }
.project-lightbox-view img { display: block; width: 100%; height: 100%; max-height: 100%; object-fit: contain; transform-origin: center; user-select: none; }
.lightbox-prev, .lightbox-next { position: absolute; top: 50%; translate: 0 -50%; background: var(--surface); }
.lightbox-prev { left: .4rem; }
.lightbox-next { right: .4rem; }
</style>
