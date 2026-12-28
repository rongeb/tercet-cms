import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Row } from '../db.ts'

/** Limit per account and per address: slows down the attacker without letting them lock someone else's account. */
export const loginLimits = (app: FastifyInstance, field: string) => [
  app.limit({ max: app.limits.login * 4, timeWindow: '15 minutes' }),
  app.limit({
    max: app.limits.login, timeWindow: '15 minutes',
    key: (request: FastifyRequest) => `${request.ip}|${String((request.body as Row)?.[field] ?? '').toLowerCase().slice(0, 254)}`,
  }),
]
