import type { Faq } from '../seo/model.ts'

/** Everything sent to the provider: the page's public text and SEO fields, nothing else. */
export interface SuggestInput {
  lang: string
  /** Language of the person reading the advice. */
  editorLang: string
  siteName: string
  siteDescription: string
  pageTitle: string
  url: string
  text: string
  current: { title: string; description: string; summary: string; faq: Faq[]; og_title: string; og_description: string }
  /** Codes of the points to fix, taken from the audit. */
  problems: string[]
}
export interface Suggestion {
  title: string; description: string; summary: string; faq: Faq[]; og_title: string; og_description: string
  advice: string[]
}

/** Another provider can be plugged in by implementing this interface. */
export interface SeoAssistant { suggest(input: SuggestInput): Promise<Suggestion> }

export type AiFailure = 'refused' | 'unusable' | 'busy' | 'account' | 'unavailable'
export class AiError extends Error {
  readonly reason: AiFailure
  constructor(reason: AiFailure, cause?: unknown) { super(`AI assistance: ${reason}`, { cause }); this.reason = reason }
}
