<script setup>
import {onMounted, onUnmounted, ref} from 'vue'

const emit = defineEmits(['scanned'])
const video = ref(null)
const error = ref('')
let stream
let frame
let closed = false
let lastScan = 0

async function start() {
  try {
    const detector = new window.BarcodeDetector()
    const camera = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: 'environment'}}, audio: false})
    if (closed) return camera.getTracks().forEach(track => track.stop())
    stream = camera
    video.value.srcObject = stream
    await video.value.play()

    async function scan(now) {
      if (closed) return
      if (now - lastScan >= 120 && video.value?.readyState >= 2) {
        lastScan = now
        try {
          const codes = await detector.detect(video.value)
          if (closed) return
          const code = codes.find(item => item.rawValue?.trim())?.rawValue.trim()
          if (code && code.length <= 100) {
            emit('scanned', code)
            return
          }
          if (code) error.value = '扫到的内容超过 SN 的 100 字符限制。'
        } catch {
          if (!closed) error.value = '扫码暂不可用，请手动输入 SN。'
          return
        }
      }
      if (!closed) frame = requestAnimationFrame(scan)
    }

    if (!closed) frame = requestAnimationFrame(scan)
  } catch (caught) {
    if (!closed) error.value = caught.name === 'NotAllowedError' ? '请允许使用摄像头后重新打开扫码。' : '无法打开摄像头，请手动输入 SN。'
  }
}

onMounted(start)
onUnmounted(() => {
  closed = true
  if (frame) cancelAnimationFrame(frame)
  stream?.getTracks().forEach(track => track.stop())
})
</script>

<template>
  <div class="scan-stage">
    <video ref="video" autoplay muted playsinline aria-label="扫码相机画面"></video>
    <p v-if="error" class="danger" role="alert">{{ error }}</p>
    <p v-else class="muted">将条码或二维码对准摄像头。</p>
  </div>
</template>

<style scoped>
.scan-stage video { display: block; width: 100%; max-height: 52dvh; aspect-ratio: 4 / 3; object-fit: contain; background: #14161b; border-radius: 10px; }
.scan-stage p { margin: .65rem 0 0; }
</style>
