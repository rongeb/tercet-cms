import type { FastifyReply, FastifyRequest } from 'fastify'
import { notFound } from '../app.ts'
import type { Row } from '../db.ts'
import { msg, parseMessage } from '../messages.ts'
import { MAX_UPLOAD_BYTES, UploadError, safePath, storeUpload } from '../security/uploads.ts'

/** Input errors, field by field, as codes translated by the interface. */
export const invalid = (reply: FastifyReply, errors: Record<string, string>) =>
  reply.status(422).send({ errors: Object.fromEntries(Object.entries(errors).map(([field, text]) => [field, parseMessage(text)])) })

export const idOf = (request: { params: unknown }) => {
  const id = Number((request.params as Row).id)
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw notFound()
  return id
}

export const UPLOAD_LIMITS = { attachFieldsToBody: true as const, limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10, fieldSize: 10_000, parts: 12 } }
export async function receiveFile(request: FastifyRequest, dir: string) {
  const file = (request.body as Row)?.file
  if (!file || typeof file.toBuffer !== 'function' || !file.filename) throw new UploadError(msg('upload.empty'))
  const stored = await storeUpload(dir, file.filename, await file.toBuffer())
  // A BMP has become a PNG: the name given on download must follow.
  const original = withoutNul(file.filename).replace(/\.bmp$/i, `.${stored.ext}`).slice(-200)
  return { stored, original }
}
// A file upload is read after the general check on requests.
const withoutNul = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\0', '') : '')
export const textField = (request: FastifyRequest, name: string, max: number) => withoutNul((request.body as Row)?.[name]?.value).trim().slice(0, max)

export function sendMemberFile(reply: FastifyReply, dir: string, file: Row) {
  safePath(dir, file.name)
  // Always as a download: a file sent by a client does not open in the back office.
  const ascii = file.original_name.replace(/[^\w. -]/g, '_')
  return reply.header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.original_name)}`)
    .header('cache-control', 'private, no-store').sendFile(file.name, dir, { cacheControl: false })
}
