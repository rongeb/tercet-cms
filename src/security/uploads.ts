import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, rename, rm, writeFile, access } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import { fileTypeFromBuffer } from 'file-type'
import sharp from 'sharp'
import { msg } from '../messages.ts'
import { decodeBmp } from './bmp.ts'
import { cleanSvg } from './svg.ts'

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const MAX_PIXELS = 50_000_000
const IMAGES = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif']
const TEXTS = ['txt', 'csv']
/** Rewritten before saving: the SVG is cleaned, the BMP becomes a PNG that every browser displays. */
const CONVERTED = ['svg', 'bmp']

// Accepted extension -> real types allowed according to the file's signature.
const SIGNATURES: Record<string, string[]> = {
  jpg: ['jpg'], jpeg: ['jpg'], png: ['png', 'apng'], gif: ['gif'], webp: ['webp'], avif: ['avif'],
  pdf: ['pdf'], epub: ['epub'], rtf: ['rtf'],
  doc: ['cfb', 'doc'], xls: ['cfb', 'xls'], ppt: ['cfb', 'ppt'],
  docx: ['docx', 'zip'], xlsx: ['xlsx', 'zip'], pptx: ['pptx', 'zip'], odt: ['odt'], ods: ['ods'], odp: ['odp'],
  mp4: ['mp4', 'm4v'], mkv: ['mkv', 'webm'], ogv: ['ogv', 'ogg', 'ogm', 'ogx'], webm: ['webm'],
  mp3: ['mp3'], wav: ['wav'], ogg: ['ogg', 'oga', 'opus'], zip: ['zip'], gz: ['gz', 'tar.gz'], tar: ['tar'],
}
export const ACCEPTED = [...CONVERTED, ...Object.keys(SIGNATURES), ...TEXTS]
const ICONS: Record<string, string[]> = {
  'word.png': ['doc', 'docx', 'odt', 'rtf', 'txt'], 'excel.png': ['xls', 'xlsx', 'ods', 'csv'],
  'powerpoint.png': ['ppt', 'pptx', 'odp'], 'pdf.png': ['pdf', 'epub'], 'audio.png': ['mp3', 'wav', 'ogg'],
  'video.png': ['mp4', 'mkv', 'ogv', 'webm'], 'zipfile.png': ['zip', 'gz', 'tar'],
}
export const iconFor = (ext: string) => Object.keys(ICONS).find((icon) => ICONS[icon]?.includes(ext)) ?? 'zipfile.png'
/** Pixel image, which the application can rotate. */
export const isImage = (ext: string) => IMAGES.includes(ext)

export class UploadError extends Error {}
export interface Stored { name: string; ext: string; size: number; thumbnail: string | null }

/** Prevents any escape from the folder, even if a name coming from the database has been tampered with. */
export function safePath(dir: string, name: string): string {
  const root = resolve(dir)
  const path = resolve(root, name)
  if (basename(name) !== name || !path.startsWith(root + sep)) throw new UploadError(msg('upload.name'))
  return path
}

export async function storeUpload(dir: string, filename: string, data: Buffer): Promise<Stored> {
  const ext = extname(filename).slice(1).toLowerCase()
  if (!ACCEPTED.includes(ext)) throw new UploadError(msg('upload.type', { list: ACCEPTED.join(', ') }))
  if (data.length === 0) throw new UploadError(msg('upload.empty'))
  if (data.length > MAX_UPLOAD_BYTES) throw new UploadError(msg('upload.size'))

  if (ext === 'svg') return storeSvg(dir, filename, data)
  if (ext === 'bmp') return storeBmp(dir, filename, data)
  const detected = (await fileTypeFromBuffer(data))?.ext as string | undefined
  const valid = TEXTS.includes(ext) ? !detected && !data.includes(0) : !!detected && SIGNATURES[ext]!.includes(detected)
  if (!valid) throw new UploadError(msg('upload.mismatch'))

  const name = freshName(filename, ext)
  let output = data
  let thumbnail: string | null = null
  await mkdir(dir, { recursive: true })
  if (isImage(ext)) {
    try {
      // Re-encoding removes hidden data and EXIF metadata (including the GPS position).
      output = await sharp(data, { animated: ext === 'gif' || ext === 'webp', limitInputPixels: MAX_PIXELS }).autoOrient().toBuffer()
      thumbnail = thumbnailName(name)
      await writeThumbnail(output, safePath(dir, thumbnail))
    } catch {
      throw new UploadError(msg('upload.unreadable'))
    }
  }
  await writeFile(safePath(dir, name), output, { flag: 'wx' })
  return { name, ext, size: output.length, thumbnail }
}

function freshName(filename: string, ext: string): string {
  const stem = basename(filename, extname(filename)).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'fichier'
  return `${stem}-${randomBytes(6).toString('hex')}.${ext}`
}
const thumbnailName = (name: string) => `thumb-${name.replace(/\.[^.]+$/, '')}.webp`

async function storeSvg(dir: string, filename: string, data: Buffer): Promise<Stored> {
  const svg = cleanSvg(data)
  if (!svg) throw new UploadError(msg('upload.svg'))
  const output = Buffer.from(svg)
  const name = freshName(filename, 'svg')
  const thumbnail = thumbnailName(name)
  await mkdir(dir, { recursive: true })
  try { await writeThumbnail(output, safePath(dir, thumbnail)) } catch { throw new UploadError(msg('upload.unreadable')) }
  await writeFile(safePath(dir, name), output, { flag: 'wx' })
  return { name, ext: 'svg', size: output.length, thumbnail }
}

async function storeBmp(dir: string, filename: string, data: Buffer): Promise<Stored> {
  let png: Buffer
  try {
    const image = decodeBmp(data)
    if (!image) throw new Error('BMP invalide')
    png = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 }, limitInputPixels: MAX_PIXELS }).png().toBuffer()
  } catch {
    throw new UploadError(msg('upload.unreadable'))
  }
  return storeUpload(dir, `${basename(filename, extname(filename))}.png`, png)
}

async function writeThumbnail(data: Buffer | string, target: string) {
  await writeFile(target, await sharp(data, { limitInputPixels: MAX_PIXELS }).resize(200, 200, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer())
}

const originalOf = (name: string) => `original-${name}`
const exists = (path: string) => access(path).then(() => true, () => false)

export async function rotateImage(dir: string, name: string, thumbnail: string | null, angle: 90 | -90) {
  const path = safePath(dir, name)
  const original = safePath(dir, originalOf(name))
  if (!(await exists(original))) await copyFile(path, original)
  const rotated = await sharp(path, { limitInputPixels: MAX_PIXELS }).rotate(angle).toBuffer()
  await writeFile(`${path}.tmp`, rotated)
  await rename(`${path}.tmp`, path)
  if (thumbnail) await writeThumbnail(rotated, safePath(dir, thumbnail))
}

export async function restoreImage(dir: string, name: string, thumbnail: string | null): Promise<boolean> {
  const original = safePath(dir, originalOf(name))
  if (!(await exists(original))) return false
  const path = safePath(dir, name)
  await rename(original, path)
  if (thumbnail) await writeThumbnail(path, safePath(dir, thumbnail))
  return true
}

export async function removeUpload(dir: string, name: string, thumbnail: string | null) {
  const names = [name, originalOf(name), ...(thumbnail ? [thumbnail] : [])]
  await Promise.all(names.map((n) => rm(safePath(dir, n), { force: true })))
}

export const filesDir = (storage: string) => join(storage, 'filesbank')
export const memberDir = (storage: string) => join(storage, 'member-files')
