<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { ChevronDown, Download, Ellipsis } from 'lucide-vue-next';

defineProps({ label: { type:String, default:'导出' } });
const host = ref(null);
const opener = ref(null);
const open = ref(false);
function close() { open.value = false; }
function outside(event) { if (open.value && !host.value?.contains(event.target)) close(); }
onMounted(() => document.addEventListener('pointerdown', outside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside));
</script>

<template>
  <div ref="host" class="glass-dropdown" @keydown.esc.stop.prevent="close(); opener.focus()">
    <button ref="opener" class="button" type="button" :aria-expanded="open" @click="open = !open">
      <component :is="label === '更多' ? Ellipsis : Download" :size="17" />{{ label }}<ChevronDown :size="15" />
    </button>
    <div v-if="open" class="glass glass-popover" @click="close"><slot /></div>
  </div>
</template>
