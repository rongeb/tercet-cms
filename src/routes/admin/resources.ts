import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { HttpError, audit, notFound } from '../../app.ts'
import type { Row } from '../../db.ts'
import { CONTENT_TYPES, FieldError, draftContentUrl, fieldsFor, linkCopy, submitForm, type Field, type Resource } from '../../domain/resources.ts'
import { lockDraft } from '../../domain/publishing.ts'
import { idOf, invalid } from '../common.ts'
import { FlatBody, IdParams, QueryTexts } from '../schemas.ts'

/** List, creation, editing and deletion, described by domain/resources.ts. */
export function registerResource(instance: FastifyInstance, resource: Resource) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db } = app
  const typed = resource.key === 'contents'
  const byId = { params: IdParams }
  type Rights = { config?: { access?: 'admin'; draft?: boolean } }
  const access: Rights = resource.admin ? { config: { access: 'admin' } } : {}
  const write: Rights = resource.draft ? { config: { draft: true } } : access

  const form = async (values: Row) => {
    const type = typed ? (CONTENT_TYPES.some((t) => t.value === values.type) ? values.type : 'content') : undefined
    const fields = fieldsFor(resource, type)
    return {
      readonly: !!resource.readonly, preview: !!resource.previewPage, draft: !!resource.draft, type,
      ...(type === 'link' && values.source_id ? { sourceUrl: await draftContentUrl(db, values.source_id) } : {}),
      fields: await Promise.all(fields.map(async ({ name, type: kind, help, options }) => ({ name, type: kind, help: !!help, ...(options ? { options: await options(db) } : {}) }))),
      values: Object.fromEntries(fields.map((f) => [f.name, f.name === 'type' ? type : display(f, values[f.name])])),
    }
  }

  const formOf = (request: FastifyRequest, id?: number) => ({ body: request.body as Row, id, actorId: request.user!.id, passwordless: app.identity.size > 0 })
  const save = async (request: FastifyRequest, reply: FastifyReply, id?: number) => {
    const outcome = await submitForm(db, resource, formOf(request, id), 'tx', (_q, saved) => saved)
    if ('errors' in outcome) return invalid(reply, outcome.errors)
    await audit(request, id ? 'updated' : 'created', `${resource.key} ${outcome.result}`)
    return { id: outcome.result }
  }
  if (resource.previewPage) {
    // Check only: the interface shows the errors, then opens the preview (shell.ts) in another tab.
    const verify = async (request: FastifyRequest, reply: FastifyReply, id?: number) => {
      const outcome = await submitForm(db, resource, formOf(request, id), 'dryRun', () => true)
      return 'errors' in outcome ? invalid(reply, outcome.errors) : { ok: true }
    }
    const config = { config: { draft: true } }
    app.post(`/${resource.key}/preview`, { ...config, schema: { body: FlatBody } }, async (request, reply) => verify(request, reply))
    app.post(`/${resource.key}/:id/preview`, { ...config, schema: { ...byId, body: FlatBody } }, async (request, reply) => verify(request, reply, idOf(request)))
  }

  app.get(`/${resource.key}`, access, async () => ({
    columns: resource.columns, rows: await db.rows(resource.list), readonly: !!resource.readonly, creatable: !resource.readonly && !resource.noCreate,
    intro: !!resource.intro, deleteWarning: !!resource.deleteWarning, draft: !!resource.draft,
  }))
  if (!resource.readonly && !resource.noCreate) {
    app.get(`/${resource.key}/new`, { ...access, schema: { querystring: QueryTexts } }, async (request) => {
      const allowed = resource.fields.map((f) => f.name)
      const query = Object.fromEntries(Object.entries(request.query).filter(([k]) => allowed.includes(k)))
      const source = typed && query.type === 'link' && /^\d{1,9}$/.test(query.source_id ?? '') ? await linkCopy(db, Number(query.source_id)) : undefined
      return form({ ...Object.fromEntries(resource.fields.map((f) => [f.name, f.initial])), ...query, source_id: undefined, ...source })
    })
    app.post(`/${resource.key}`, { ...write, schema: { body: FlatBody } }, async (request, reply) => save(request, reply))
  }
  app.get(`/${resource.key}/:id`, { ...access, schema: byId }, async (request) => {
    const row = await db.one(`SELECT * FROM ${resource.table} WHERE id = $1`, [idOf(request)])
    if (!row) throw notFound()
    return form(row)
  })
  if (!resource.readonly) app.put(`/${resource.key}/:id`, { ...write, schema: { ...byId, body: FlatBody } }, async (request, reply) => save(request, reply, idOf(request)))
  // Deleting a page may remove it from the site; a section or a content, only from the draft.
  app.delete(`/${resource.key}/:id`, { ...(resource.key === 'pages' ? access : write), schema: byId }, async (request) => {
    const id = idOf(request)
    try {
      await db.tx(async (q) => {
        // Deleting a space deletes its pages.
        if (resource.draft || resource.key === 'spaces') await lockDraft(q, 'edit')
        await resource.beforeDelete?.({ db: q, id, actorId: request.user!.id, admin: request.user!.role === 'admin' })
        if (!(await q.run(`DELETE FROM ${resource.table} WHERE id = $1`, [id]))) throw notFound()
      })
    } catch (error) {
      if (error instanceof FieldError) throw new HttpError(409, error.message)
      throw error
    }
    await audit(request, 'deleted', `${resource.key} ${id}`)
    return { ok: true }
  })
}

function display(field: Field, value: unknown): unknown {
  // A password hash never leaves the server.
  if (field.type === 'password') return ''
  if (field.type === 'gps') return Array.isArray(value) ? value.map((p: Row) => `${p.latitude} ; ${p.longitude} ; ${p.description ?? ''}`).join('\n') : ''
  if (field.type === 'checkbox') return value === true
  return value ?? ''
}
