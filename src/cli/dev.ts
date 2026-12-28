// Server and interface rebuilt on every change, with the same origin and the same CSP as in production.
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { ROOT } from '../config.ts'

const run = (...args: string[]) => spawn(process.execPath, args, { cwd: ROOT, stdio: 'inherit' })
const children = [
  run(resolve(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--watch', '--config', 'admin/vite.config.ts'),
  run('--env-file-if-exists=.env', '--watch', 'src/server.ts'),
]
const stop = (code: number | null) => { for (const child of children) child.kill(); process.exitCode = code ?? 0 }
for (const child of children) child.once('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop(0))
