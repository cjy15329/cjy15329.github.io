import { randomUUID } from 'node:crypto'
import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import multer from 'multer'
import sharp from 'sharp'
import { httpError } from './store.js'

const upload = multer({
  storage: multer.diskStorage({
    destination: (request, file, callback) => callback(null, request.uploadDirectory),
    filename: (request, file, callback) => callback(null, randomUUID()),
  }),
  limits: {
    files: 8,
    fileSize: 20 * 1024 * 1024,
    fieldSize: 64 * 1024,
    fields: 20,
    parts: 28,
  },
}).fields([{ name: 'photos', maxCount: 8 }, { name: 'photo', maxCount: 1 }])

const fileFormats = {
  jpeg: ['jpg', 'image/jpeg'],
  png: ['png', 'image/png'],
  webp: ['webp', 'image/webp'],
  gif: ['gif', 'image/gif'],
  avif: ['avif', 'image/avif'],
}

const photoLeases = new Map()
let heicQueue = Promise.resolve()
const ownedName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp|gif|avif|heic|thumb\.webp|preview\.jpg)$/

export async function withProjectPhotoLease(dataDir, operation) {
  const key = resolve(dataDir)
  photoLeases.set(key, (photoLeases.get(key) ?? 0) + 1)
  try {
    return await operation()
  } finally {
    const remaining = photoLeases.get(key) - 1
    if (remaining) photoLeases.set(key, remaining)
    else photoLeases.delete(key)
  }
}

export function reapDeletedPhotoFiles(db, dataDir) {
  const report = { removed: 0, bytes: 0, failed: 0, deferred: photoLeases.has(resolve(dataDir)) }
  if (report.deferred) return report
  const directory = resolve(dataDir, 'photos')
  const rows = db.prepare('SELECT path,thumbnailPath,previewPath FROM photos').all()
  const referenced = new Set(rows.flatMap(photo => [photo.path, photo.thumbnailPath, photo.previewPath]))
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return report
    report.failed += 1
    console.error('检查待清理的试验照片失败', error)
    return report
  }
  for (const entry of entries) {
    if (!entry.isFile() || !ownedName.test(entry.name) || referenced.has(entry.name)) continue
    try {
      const file = resolve(directory, entry.name)
      const size = statSync(file).size
      unlinkSync(file)
      report.removed += 1
      report.bytes += size
    } catch (error) {
      if (error.code !== 'ENOENT') {
        report.failed += 1
        console.error('清理已删除的试验照片失败', error)
      }
    }
  }
  return report
}

function readMultipart(request, response) {
  return new Promise((resolveUpload, reject) => {
    upload(request, response, error => {
      if (!error) return resolveUpload()
      if (error.code === 'LIMIT_FILE_SIZE') return reject(httpError(413, '单张照片不能超过 20 MB'))
      if (error instanceof multer.MulterError) return reject(httpError(400, '每条记录最多添加 8 张照片'))
      if (!error.code) return reject(httpError(400, '无法读取上传内容，请重新选择照片'))
      reject(error)
    })
  })
}

function originalName(name, extension) {
  // multipart 表单里的 UTF-8 文件名可能被中间件按 Latin-1 解码。
  const decoded = Buffer.from(name, 'latin1').toString('utf8')
  const label = decoded.includes('\uFFFD') || [...name].some(character => character.codePointAt(0) > 255)
    ? name
    : decoded
  const base = label.split(/[\\/]/).at(-1).trim()
  return Array.from(base).slice(0, 180).join('') || `照片.${extension}`
}

async function buildThumbnail(file) {
  if (await isHeic(file.path)) {
    try {
      const output = await decodeHeic(file.path)
      return { ...output, encoding: ['heic', 'image/heic'] }
    } catch {
      throw httpError(415, 'HEIC/HEIF 照片转码失败，尺寸过大或格式不受支持。可导出为 JPEG 后重试。')
    }
  }
  try {
    const image = sharp(file.path, { limitInputPixels: 80_000_000, failOn: 'error' })
    const metadata = await image.metadata()
    const format = metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format
    const encoding = fileFormats[format]
    if (!encoding || !metadata.width || !metadata.height) {
      throw httpError(415, '照片格式须为 JPEG、PNG、WebP、GIF、AVIF 或 HEIC/HEIF')
    }
    const thumbnail = await image.rotate()
      .resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 }).toBuffer()
    const rotatesAxes = [5, 6, 7, 8].includes(metadata.orientation)
    return {
      encoding, thumbnail,
      width: rotatesAxes ? metadata.height : metadata.width,
      height: rotatesAxes ? metadata.width : metadata.height,
    }
  } catch (error) {
    if (/\.(heic|heif)$/i.test(file.originalname) || /^image\/hei[cf]$/i.test(file.mimetype)) {
      throw httpError(415, 'HEIC/HEIF 照片无法读取，可导出为 JPEG 后重试。')
    }
    if (error.status) throw error
    throw httpError(415, '照片无法解码或尺寸过大，请选择有效的图像文件')
  }
}

async function isHeic(filePath) {
  const handle = await open(filePath, 'r')
  try {
    const header = Buffer.alloc(256)
    const { bytesRead } = await handle.read(header)
    if (bytesRead < 16 || header.toString('ascii', 4, 8) !== 'ftyp') return false
    const end = Math.min(bytesRead, header.readUInt32BE(0))
    const brands = new Set([header.toString('ascii', 8, 12)])
    for (let offset = 16; offset + 4 <= end; offset += 4) brands.add(header.toString('ascii', offset, offset + 4))
    if (brands.has('avif') || brands.has('avis')) return false
    return ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'].some(brand => brands.has(brand))
  } finally {
    await handle.close()
  }
}

function decodeHeic(filePath) {
  const run = () => new Promise((resolveDecode, reject) => {
    const worker = new Worker(new URL('./heic-worker.js', import.meta.url), { workerData: filePath, execArgv: [] })
    // 任务成功、失败或超时时都释放工作线程。排队串行处理，限制内存峰值。
    let settled = false
    const finish = async (error, output) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      await worker.terminate().catch(() => {})
      if (error) reject(error)
      else resolveDecode(output)
    }
    const timer = setTimeout(() => void finish(new Error('HEIC 转码超时')), 45_000)
    worker.once('message', output => void finish(null, output))
    worker.once('error', finish)
    worker.once('exit', code => void finish(new Error(`HEIC 解码线程结束（${code}）`)))
  })
  const result = heicQueue.then(run)
  heicQueue = result.catch(() => {})
  return result
}

export async function withTimelineUpload(request, response, dataDir, handleEntry) {
  if (!request.is('multipart/form-data')) return handleEntry(request.body ?? {}, [], () => Promise.resolve([]))
  return withProjectPhotoLease(dataDir, () => persistMultipart(request, response, dataDir, handleEntry))
}

async function persistMultipart(request, response, dataDir, handleEntry) {
  request.uploadDirectory = await mkdtemp(resolve(dataDir, 'upload-'))
  const movedFiles = []
  let committed = false
  try {
    await readMultipart(request, response)
    const files = Object.values(request.files).flat()
    const result = await handleEntry(request.body, files, async () => {
      const photoDirectory = resolve(dataDir, 'photos')
      if (files.length) await mkdir(photoDirectory, { recursive: true })
      const photos = []
      for (const file of files) {
        const { encoding: [extension, mimeType], preview, thumbnail, width, height } = await buildThumbnail(file)
        const id = randomUUID()
        const path = `${id}.${extension}`
        const thumbnailPath = `${id}.thumb.webp`
        const previewPath = preview ? `${id}.preview.jpg` : null
        const original = resolve(photoDirectory, path)
        const miniature = resolve(photoDirectory, thumbnailPath)
        await rename(file.path, original)
        movedFiles.push(original)
        await writeFile(miniature, thumbnail, { flag: 'wx' })
        movedFiles.push(miniature)
        if (previewPath) {
          const previewFile = resolve(photoDirectory, previewPath)
          await writeFile(previewFile, preview, { flag: 'wx' })
          movedFiles.push(previewFile)
        }
        photos.push({
          id, fileName: originalName(file.originalname, extension), path, thumbnailPath, previewPath, mimeType, width, height,
        })
      }
      return photos
    })
    committed = result !== false
    return result
  } finally {
    // SQL 事务失败时回收未提交文件，正常上传后原图和缩略图保持不可变。
    const cleanup = [rm(request.uploadDirectory, { recursive: true, force: true })]
    if (!committed) cleanup.push(...movedFiles.map(file => rm(file, { force: true })))
    for (const result of await Promise.allSettled(cleanup)) {
      if (result.status === 'rejected') console.error('清理试验上传临时文件失败', result.reason)
    }
  }
}

export function sendPhoto(db, dataDir, request, response) {
  const { variant } = request.params
  if (!['original', 'preview', 'thumbnail'].includes(variant)) throw httpError(404, '照片不存在')
  const photo = db.prepare(`
    SELECT p.path,p.thumbnailPath,p.previewPath,p.mimeType,p.fileName FROM photos p
    JOIN timeline_entries t ON t.id=p.entryId
    WHERE p.projectId=? AND p.id=? AND t.deletedAt IS NULL
  `)
    .get(request.params.id, request.params.photoId)
  if (!photo) throw httpError(404, '照片不存在')
  const path = { original: photo.path, preview: photo.previewPath, thumbnail: photo.thumbnailPath }[variant]
  if (!path) throw httpError(404, '照片不存在')
  const type = { original: photo.mimeType, preview: 'image/jpeg', thumbnail: 'image/webp' }[variant]
  if (variant === 'original' && request.query.download === '1') response.attachment(photo.fileName)
  response.set({
    'Content-Type': type,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  return withProjectPhotoLease(dataDir, () => new Promise((done, fail) => {
    response.sendFile(resolve(dataDir, 'photos', path), error => {
      if (error && !response.destroyed) fail(error)
      else done()
    })
  }))
}
