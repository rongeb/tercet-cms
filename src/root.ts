import { resolve } from 'node:path'

/** Project folder. The same from src/ and from dist/. */
export const ROOT = resolve(import.meta.dirname, '..')
