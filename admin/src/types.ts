export interface Message { code: string; params?: Record<string, string | number> }
export type Errors = Record<string, Message>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>

export type Locale = 'en' | 'fr'
export interface User { id: number; username: string; role: 'user' | 'admin'; locale: Locale | null; mustChangePassword: boolean; hasPassword: boolean }
export interface SessionInfo { user: User | null; csrf: string; defaultLocale: Locale; providers: string[] }

export interface Option { value: string | number; label?: string }
export interface FieldDef { name: string; type: 'text' | 'textarea' | 'html' | 'number' | 'checkbox' | 'select' | 'password' | 'email' | 'image' | 'gps'; help: boolean; options?: Option[] }
export interface ResourceData { readonly: boolean; preview: boolean; draft: boolean; type?: string; sourceUrl?: string; fields: FieldDef[]; values: Row }
export interface Column { key: string; format?: 'date' | 'bool' | 'visible' | 'status' }
export interface ListData { columns: Column[]; rows: Row[]; readonly: boolean; creatable: boolean; intro: boolean; deleteWarning: boolean; draft: boolean }

export interface PageRow { id: number; title: string; slug: string; scope: 'public' | 'private'; state: 'draft' | 'live' | 'changed'; position: number; area: string | null }
export interface LibraryFile { id: number; name: string; ext: string; label: string; meta: string; size: string; url: string; preview: string; image: boolean }
export interface MemberFile { id: number; original_name: string; comment: string; author: string; email: string; status: string; created_at: string; space: string | null; preview: string; rotatable: boolean }

export interface Faq { question: string; answer: string }
export interface Source { title: string; url: string }
export interface Check { area: 'seo' | 'geo'; status: 'ok' | 'warn' | 'fail'; weight: number; code: string; params?: Record<string, string | number> }
export interface SeoValues {
  title: string; description: string; canonical_url: string; noindex: boolean; og_title: string; og_description: string; og_image: string
  schema_type: string; author: string; summary: string; in_llms: boolean; faq: Faq[]; sources: Source[]; metas: string
}
export interface SeoPage {
  page: { id: number; title: string; slug: string; visible: boolean }; head: { title: string; description: string; canonical: string }
  values: SeoValues; result: { seo: number; geo: number; checks: Check[] }; pageTypes: string[]; ai: boolean
}
export interface Suggestion { title: string; description: string; summary: string; og_title: string; og_description: string; faq: Faq[]; advice: string[] }
export interface Bot { agent: string; owner: string; use: 'search' | 'training'; visit?: boolean }
