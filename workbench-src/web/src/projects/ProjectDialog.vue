<script setup>
import {X} from 'lucide-vue-next'
import {onMounted, ref, useId} from 'vue'

const props = defineProps({title: {type: String, required: true}, busy: Boolean})
const emit = defineEmits(['close'])
const dialog = ref(null)
const titleId = useId()
onMounted(() => dialog.value.showModal())

function close() {
  if (!props.busy) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="glass project-dialog" :aria-labelledby="titleId" @cancel.prevent="close">
      <header class="project-dialog-heading">
        <h2 :id="titleId">{{ title }}</h2>
        <button class="button icon-button" type="button" :disabled="busy" aria-label="关闭弹窗" @click="close"><X :size="20" aria-hidden="true" /></button>
      </header>
      <slot />
    </dialog>
  </Teleport>
</template>

<style scoped>
.project-dialog { position: fixed; inset: 0; margin: auto; width: min(38rem, calc(100vw - 24px)); max-height: calc(100dvh - 24px); overflow: auto; padding: clamp(12px, 3vw, 22px); color: var(--text); border-radius: 18px; border: 1px solid var(--line); --glass-fill: var(--surface); }
.project-dialog::backdrop { background: rgb(3 6 11 / 58%); backdrop-filter: blur(5px); }
.project-dialog-heading { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 0 0 12px; }
.project-dialog-heading h2 { font-size: 1.25rem; font-weight: 700; margin: 0; }
</style>
