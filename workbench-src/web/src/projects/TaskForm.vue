<script setup>
import {reactive, ref} from 'vue'
import {api} from '../lib.js'

const props = defineProps({task: {type: Object, default: null}})
const emit = defineEmits(['saved', 'cancel'])
const form = reactive({
  name: props.task?.name ?? '',
  category: props.task?.category ?? '综合',
  model: props.task?.model ?? '',
  sn: props.task?.sn ?? '',
  criterion: props.task?.criterion ?? '',
  notes: props.task?.notes ?? '',
})
const busy = ref(false)
const error = ref('')

async function submit() {
  error.value = ''
  busy.value = true
  try {
    const result = await api(`/api/projects/tasks${props.task ? `/${props.task.id}` : ''}`, {
      method: props.task ? 'PATCH' : 'POST',
      body: {...form, name: form.name.trim(), model: form.model.trim(), sn: form.sn.trim()},
    })
    emit('saved', result)
  } catch (caught) {
    error.value = caught.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="task-form glass panel" @submit.prevent="submit">
    <div class="form-grid task-form-grid">
      <label class="field span-all">
        <span>任务名称</span>
        <input v-model="form.name" required maxlength="160" placeholder="例如 KH10 整机可靠性" />
      </label>
      <label class="field">
        <span>任务类别</span>
        <select v-model="form.category">
          <option>环境可靠性</option>
          <option>机械可靠性</option>
          <option>综合</option>
        </select>
      </label>
      <label class="field">
        <span>样品型号</span>
        <input v-model="form.model" maxlength="100" placeholder="逆变器型号" />
      </label>
      <label class="field">
        <span>样品 SN</span>
        <input v-model="form.sn" maxlength="100" placeholder="序列号" />
      </label>
      <label class="field span-all">
        <span>判定依据</span>
        <textarea v-model="form.criterion" rows="3" maxlength="8000" />
      </label>
      <label class="field span-all">
        <span>备注</span>
        <textarea v-model="form.notes" rows="3" maxlength="8000" />
      </label>
    </div>
    <p v-if="error" role="alert" class="danger">{{ error }}</p>
    <div class="button-row task-form-actions">
      <button class="button" type="button" :disabled="busy" @click="emit('cancel')">取消</button>
      <button class="button primary" type="submit" :disabled="busy">{{ busy ? '正在保存…' : task ? '保存更改' : '创建任务' }}</button>
    </div>
  </form>
</template>

<style scoped>
.task-form { display: grid; gap: 15px; max-width: 900px; padding: clamp(17px, 3vw, 24px); }
.task-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px; }
.task-form-grid .span-all { grid-column: 1 / -1; }
.task-form-actions { justify-content: flex-end; }
@media (max-width: 620px) { .task-form-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
