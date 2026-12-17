<script setup>
import { ref, watch } from 'vue';
import { AlertTriangle, CircleCheck, X } from 'lucide-vue-next';
import { confirmation, finishConfirmation } from './confirm.js';

const dialog = ref(null);
watch(confirmation, (value) => {
  if (value && !dialog.value.open) dialog.value.showModal();
  else if (!value && dialog.value.open) dialog.value.close();
}, { flush:'post' });
</script>

<template>
  <dialog ref="dialog" class="glass glass-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-message"
    @cancel.prevent="finishConfirmation()" @click.self="finishConfirmation()">
    <div v-if="confirmation" class="dialog-body stack" @click.stop>
      <div class="section-heading">
        <span class="section-icon" :class="{danger:confirmation.danger}"><component :is="confirmation.danger ? AlertTriangle : CircleCheck" :size="22" /></span>
        <button type="button" class="icon-button" aria-label="关闭确认窗口" @click="finishConfirmation()"><X :size="20" /></button>
      </div>
      <h2 id="confirm-title">{{ confirmation.title || '确认操作' }}</h2>
      <p id="confirm-message" class="muted">{{ confirmation.message }}</p>
      <div class="button-row dialog-actions">
        <button type="button" class="button" autofocus @click="finishConfirmation()">取消</button>
        <button type="button" :class="confirmation.danger ? 'button danger-button' : 'primary'" @click="finishConfirmation(true)">
          {{ confirmation.confirmLabel || '确认' }}
        </button>
      </div>
    </div>
  </dialog>
</template>
