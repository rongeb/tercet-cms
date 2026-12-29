import { resolve } from 'node:path'
import { readdirSync } from 'node:fs'
import { Liquid } from 'liquidjs'
import { ROOT } from './config.ts'

const VIEWS = resolve(ROOT, 'views')

/**
 * Only the files of the views folder are templates: a content entered in the back office
 * is never interpreted as Liquid. All output is escaped, except with the `raw` filter,
 * reserved for HTML that has already gone through cleanHtml.
 */
export function createEngine(cache: boolean): Liquid {
  const engine = new Liquid({
    root: VIEWS, extname: '.liquid', cache, outputEscape: 'escape',
    ownPropertyOnly: true, jsTruthy: true, strictFilters: true, timezoneOffset: 'Europe/Paris',
    // Month names must not follow the language of the server.
    locale: 'en-GB',
    parseLimit: 1e7, renderLimit: 5_000, memoryLimit: 1e8,
  })
  engine.registerFilter('at', (items: { position: number }[] | undefined, position: number) =>
    (items ?? []).find((item) => item.position === position))
  return engine
}

/** Page templates offered in the back office (views/site/pages and views/space/pages). */
export function pageTemplates(scope: 'public' | 'private'): string[] {
  const dir = resolve(VIEWS, scope === 'public' ? 'site' : 'space', 'pages')
  return readdirSync(dir).filter((f) => f.endsWith('.liquid')).map((f) => f.slice(0, -'.liquid'.length)).sort()
}
