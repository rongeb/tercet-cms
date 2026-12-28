import { Type, type TSchema } from 'typebox'

/**
 * Expected shape of the requests. Fastify rejects the rest (400) before any processing.
 * The rules specific to each field, and their messages (422), stay in the forms.
 * Extra fields ("_csrf") are not removed: the CSRF check comes after validation.
 */
const Short = Type.Optional(Type.String({ maxLength: 1_000 }))
export const LongText = Type.Optional(Type.String({ maxLength: 50_000 }))

export const IdParams = Type.Object({ id: Type.String() })
export const SlugParams = Type.Object({ slug: Type.String() })

/** Optional text fields. */
export const texts = <const N extends readonly string[]>(...names: N) =>
  Type.Object(Object.fromEntries(names.map((n) => [n, Short])) as { [K in N[number]]: typeof Short })

export const VisitorBody = Type.Object({ name: Short, company: Short, email: Short, body: LongText, site_web: Short, form_token: Short })

/** Form described by domain/resources.ts: simple values, never an object or a list. */
export const FlatBody = Type.Object({}, { additionalProperties: Type.Unsafe<string | number | boolean | null>({ type: ['string', 'number', 'boolean', 'null'] }) as TSchema })

export const QueryTexts = Type.Object({}, { additionalProperties: Type.String() })

const nullable = <S extends TSchema>(schema: S) => Type.Union([schema, Type.Null()])
/** Also declared as output: a field forgotten here cannot leave the server. */
export const SessionOut = Type.Object({
  user: nullable(Type.Object({ id: Type.Integer(), username: Type.String(), role: Type.String(), locale: nullable(Type.String()), mustChangePassword: Type.Boolean(), hasPassword: Type.Boolean() })),
  providers: Type.Array(Type.String()),
  csrf: Type.String(), defaultLocale: Type.String(),
})
const Moment = Type.Unsafe<Date>(Type.String({ format: 'date-time' }))
export const NavOut = Type.Object({ data: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), slug: Type.String(), position: Type.Integer() })) })
const ContentOut = Type.Object({
  id: Type.Integer(), type: Type.String(), title: Type.String(), subtitle: Type.String(), html: Type.String(), image: Type.String(), image2: Type.String(),
  author: Type.String(), themes: Type.String(), text1: Type.String(), text2: Type.String(), text3: Type.String(), gps: Type.Unknown(),
  position: Type.Integer(), created_at: Moment, updated_at: Moment,
})
export const PageOut = Type.Object({ data: Type.Object({ id: Type.Integer(), title: Type.String(), slug: Type.String(),
  sections: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), position: Type.Integer(), contents: Type.Array(ContentOut) })) }) })
export const CommentsOut = Type.Object({ data: Type.Array(Type.Object({ id: Type.Integer(), article_id: Type.Integer(), name: Type.String(), company: Type.String(), body: Type.String(), created_at: Moment })) })
export const SearchOut = Type.Object({ results: Type.Array(Type.Object({ title: Type.String(), subtitle: Type.String(), text: Type.String(), updated_at: Moment, page: Type.String(), slug: Type.String(), section: Type.String() })) })
