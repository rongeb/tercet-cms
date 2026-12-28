import multipart from '@fastify/multipart'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance } from 'fastify'
import { Type } from 'typebox'
import { HttpError, audit, notFound } from '../../app.ts'
import { msg } from '../../messages.ts'
import { ACCEPTED, UploadError, filesDir, iconFor, isImage, memberDir, removeUpload, restoreImage, rotateImage, safePath } from '../../security/uploads.ts'
import { UPLOAD_LIMITS, idOf, invalid, receiveFile, sendMemberFile, textField } from '../common.ts'
import { IdParams, LongText, texts } from '../schemas.ts'

const byId = { schema: { params: IdParams } }
const cut = (value: string | undefined, max: number) => (value ?? '').trim().slice(0, max)

/** File library of the site. */
export async function fileRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config } = app
  const dir = filesDir(config.STORAGE_DIR)

  app.get('/files', async () => ({
    accept: ACCEPTED.map((e) => `.${e}`).join(','),
    files: (await db.rows('SELECT id, name, ext, label, meta, size, thumbnail FROM files ORDER BY id DESC'))
      .map(({ thumbnail, ...f }) => ({ ...f, url: `/filesbank/${f.name}`, preview: thumbnail ? `/filesbank/${thumbnail}` : `/assets/${iconFor(f.ext)}`, image: !!thumbnail })),
  }))
  await app.register(async (upload) => {
    await upload.register(multipart, UPLOAD_LIMITS)
    upload.post('/files', async (request, reply) => {
      try {
        const { stored } = await receiveFile(request, dir)
        const row = await db.one('INSERT INTO files (name, ext, size, thumbnail, label, meta) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
          [stored.name, stored.ext, stored.size, stored.thumbnail, textField(request, 'label', 128), textField(request, 'meta', 2000)])
        await audit(request, 'fileAdded', stored.name)
        return { id: row!.id }
      } catch (error) {
        if (error instanceof UploadError) return invalid(reply, { file: error.message })
        throw error
      }
    })
  })
  app.put('/files/:id', { schema: { params: IdParams, body: Type.Object({ label: LongText, meta: LongText }) } }, async (request) => {
    if (!(await db.run('UPDATE files SET label = $1, meta = $2 WHERE id = $3', [cut(request.body.label, 128), cut(request.body.meta, 2000), idOf(request)]))) throw notFound()
    return { ok: true }
  })
  app.get('/files/:id/usage', byId, async (request) => {
    const file = await db.one('SELECT name FROM files WHERE id = $1', [idOf(request)])
    if (!file) throw notFound()
    const used = 'strpos(html, $1) > 0 OR strpos(image, $1) > 0 OR strpos(image2, $1) > 0'
    const contents = await db.rows(`SELECT id, min(title) AS title, bool_or(live) AS live FROM (SELECT id, title, false AS live FROM contents WHERE ${used}
      UNION ALL SELECT id, title, true FROM live_contents WHERE ${used}) c GROUP BY id ORDER BY live DESC, id LIMIT 10`, [file.name])
    // Still online, even if the draft no longer uses it.
    return { live: contents.some((c) => c.live), contents: contents.map(({ id, title }) => ({ id, title })) }
  })
  app.delete('/files/:id', byId, async (request) => {
    const file = await db.one('DELETE FROM files WHERE id = $1 RETURNING name, thumbnail', [idOf(request)])
    if (!file) throw notFound()
    await removeUpload(dir, file.name, file.thumbnail)
    await audit(request, 'fileDeleted', file.name)
    return { ok: true }
  })
  app.get('/editor/templates', async () => ({ templates: await db.rows('SELECT id, label, html FROM html_templates ORDER BY label') }))
}

/** Files sent by the extranet's clients. */
export async function memberFileRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config } = app
  const dir = memberDir(config.STORAGE_DIR)
  const find = async (request: { params: unknown }) => {
    const file = await db.one('SELECT * FROM member_files WHERE id = $1', [idOf(request)])
    if (!file) throw notFound()
    return file
  }

  app.get('/', { schema: { querystring: texts('status') } }, async (request) => {
    const status = request.query.status === 'validated' ? 'validated' : 'waiting'
    const files = await db.rows(`SELECT f.id, f.original_name, f.ext, f.comment, f.author, f.email, f.status, f.thumbnail, f.created_at, s.name AS space
      FROM member_files f LEFT JOIN spaces s ON s.id = f.space_id WHERE f.status = $1 ORDER BY f.created_at DESC`, [status])
    return { files: files.map(({ thumbnail, ...f }) => ({ ...f, preview: thumbnail ? `/admin/api/uploads/${f.id}/thumbnail` : `/assets/${iconFor(f.ext)}`, rotatable: !!thumbnail && isImage(f.ext) })) }
  })
  app.get('/:id/download', byId, async (request, reply) => sendMemberFile(reply, dir, await find(request)))
  app.get('/:id/thumbnail', byId, async (request, reply) => {
    const file = await find(request)
    if (!file.thumbnail) throw notFound()
    safePath(dir, file.thumbnail)
    return reply.header('cache-control', 'private, no-store').sendFile(file.thumbnail, dir, { cacheControl: false })
  })
  app.post('/:id/validate', byId, async (request) => {
    const file = await find(request)
    await db.run("UPDATE member_files SET status = 'validated' WHERE id = $1", [file.id])
    await audit(request, 'uploadValidated', file.original_name)
    return { ok: true }
  })
  app.put('/:id/comment', { schema: { params: IdParams, body: Type.Object({ comment: LongText }) } }, async (request) => {
    await db.run('UPDATE member_files SET comment = $1 WHERE id = $2', [cut(request.body.comment, 2000), (await find(request)).id])
    return { ok: true }
  })
  app.delete('/:id', byId, async (request) => {
    const file = await find(request)
    await db.run('UPDATE member_files SET status = $1, thumbnail = NULL WHERE id = $2', [file.status === 'validated' ? 'obsolete' : 'refused', file.id])
    await removeUpload(dir, file.name, file.thumbnail)
    await audit(request, 'uploadDeleted', file.original_name)
    return { ok: true }
  })
  app.post('/:id/image', { schema: { params: IdParams, body: texts('action') } }, async (request) => {
    const file = await find(request)
    const action = request.body.action
    if (!file.thumbnail || !isImage(file.ext) || !['left', 'right', 'restore'].includes(action ?? '')) throw new HttpError(422, msg('notRotatable'))
    if (action === 'restore') return { changed: await restoreImage(dir, file.name, file.thumbnail) }
    await rotateImage(dir, file.name, file.thumbnail, action === 'left' ? -90 : 90)
    return { changed: true }
  })
}
