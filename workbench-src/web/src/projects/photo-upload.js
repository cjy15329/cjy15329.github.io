export const photoAccept = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif'

export function isHeic(file) {
  return /^image\/(heic|heif)/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
}

export function makeUploadKey() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export async function preparePhoto(file, compress) {
  // PNG、动图和 HEIC 保留原始字节。HEIC 的网页预览由服务端转换。
  if (!compress || isHeic(file) || !/\.(jpe?g|webp|avif)$/i.test(file.name) && !/^image\/(jpeg|webp|avif)$/i.test(file.type)) return file
  let image
  try {
    image = await createImageBitmap(file, {imageOrientation: 'from-image'})
    const ratio = 2560 / Math.max(image.width, image.height)
    if (ratio >= 1) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * ratio))
    canvas.height = Math.max(1, Math.round(image.height * ratio))
    const context = canvas.getContext('2d', {alpha: false})
    if (!context) return file
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!result) return file
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
    return new File([result], name, {type: 'image/jpeg', lastModified: file.lastModified})
  } catch {
    // 浏览器无法解码时继续提交原文件，由服务端给出明确的校验错误。
    return file
  } finally {
    image?.close()
  }
}

export function uploadPhoto(target, file, uploadKey, updateProgress) {
  return new Promise((resolve, reject) => {
    const body = new FormData()
    body.set('photos', file)
    body.set('uploadKey', uploadKey)
    const request = new XMLHttpRequest()
    request.open('POST', target)
    request.responseType = 'json'
    request.timeout = 120_000
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) updateProgress(Math.min(99, Math.round(event.loaded / event.total * 100)))
    }
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response) {
        updateProgress(100)
        resolve(request.response)
      } else {
        if (request.status === 401) window.dispatchEvent(new Event('session-expired'))
        reject(new Error(request.response?.error || `照片上传失败（${request.status}）`))
      }
    }
    request.onerror = () => reject(new Error('网络连接中断，可单独重试这张照片。'))
    request.ontimeout = () => reject(new Error('照片上传超时，可单独重试这张照片。'))
    request.send(body)
  })
}
