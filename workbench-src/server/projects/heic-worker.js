import { readFile } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import libheif from 'libheif-js/wasm-bundle.js'
import sharp from 'sharp'

// 将耗时的 HEVC 解码留在独立工作线程，完成后由父线程释放整个 WASM 实例。
const decoder = new (await libheif).HeifDecoder()
const [image] = decoder.decode(await readFile(workerData))
if (!image) throw new Error('HEIF 没有可解码的图像')
const width = image.get_width()
const height = image.get_height()
if (!width || !height || width * height > 52_000_000) throw new Error('HEIF 图像尺寸过大')
const pixels = await new Promise((resolve, reject) => {
  const output = { data: new Uint8ClampedArray(width * height * 4), width, height }
  image.display(output, result => result ? resolve(result.data) : reject(new Error('HEIF 图像解码失败')))
})
const decoded = sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), {
  raw: { width, height, channels: 4 },
}).flatten({ background: '#ffffff' })
const preview = await decoded.clone().resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality: 90 }).toBuffer()
const thumbnail = await decoded.resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
  .webp({ quality: 80 }).toBuffer()
parentPort.postMessage({ width, height, preview, thumbnail })
