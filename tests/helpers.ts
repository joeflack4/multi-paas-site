import { randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import Stripe from 'stripe'
import { inject, expect } from 'vitest'
import { createApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createControlLink } from '../src/control/link.js'
import { createPool, migrate, type Pool } from '../src/db.js'
import { createInvite } from '../src/invites.js'
import { createPayments } from '../src/payments/index.js'
import type { Payments } from '../src/payments/types.js'

export const PASSWORD = 'a long test password'

/** A new, empty database for one test file */
export async function testDatabase() {
  const name = `t_${randomBytes(8).toString('hex')}`
  const admin = new pg.Client(`${inject('postgres')}/postgres`)
  await admin.connect()
  await admin.query(`create database ${name}`)
  await admin.end()
  const url = `${inject('postgres')}/${name}`
  const pool = createPool(url)
  await migrate(pool)
  return { pool, url }
}

export interface Send {
  cookie?: string
  /** null: no Origin header */
  origin?: string | null
  ip?: string
  headers?: Record<string, string>
}

export function testApp(
  database: { pool: Pool; url: string },
  env: Record<string, string> = {},
  makePayments?: (pool: Pool) => Payments,
) {
  const config = loadConfig({ DATABASE_URL: database.url, ...env })
  const { pool } = database
  const payments = makePayments?.(pool) ?? createPayments(config, pool)
  const logs: string[] = []
  const log = (line: string) => logs.push(line)
  // A new one remembers nothing: not that Control was down, nor when a page last sent
  const link = createControlLink(pool, config, log)
  const app = createApp({ config, pool, payments, log, link })

  function request(method: string, path: string, options: Send = {}, body?: string, type?: string) {
    const headers = new Headers(options.headers)
    if (options.cookie) headers.set('cookie', options.cookie)
    if (type) headers.set('content-type', type)
    const origin = options.origin === undefined ? config.appUrl : options.origin
    if (method !== 'GET' && origin !== null) headers.set('origin', origin)
    const incoming = { socket: { remoteAddress: options.ip ?? '10.0.0.1' } }
    return app.request(path, { method, headers, body }, { incoming })
  }
  const get = (path: string, options?: Send) => request('GET', path, options)
  const post = (path: string, form: Record<string, string> = {}, options?: Send) =>
    request('POST', path, options, new URLSearchParams(form).toString(), 'application/x-www-form-urlencoded')

  /** Invites someone, signs them up, and returns their cookie and id */
  async function signUp(email: string = `${randomUUID()}@example.com`, ip: string = randomUUID()) {
    const invite = await createInvite(pool, email)
    const response = await post('/sign-up', { invite, password: PASSWORD }, { ip })
    expect(response.status).toBe(303)
    const { rows } = await pool.query<{ id: string }>('select id from "user" where email = $1', [email])
    return { email, cookie: cookieOf(response), id: rows[0]!.id }
  }

  return { app, config, pool, payments, link, logs, request, get, post, signUp }
}

export const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')

export const nodeForm = (fields: Record<string, string> = {}) => ({
  form_id: randomUUID(),
  name: 'My node',
  purpose: 'Answer questions about our orders',
  expected_use: 'small',
  data_location: 'us',
  sensitive_data: 'none',
  ...fields,
})

export const { webhooks } = new Stripe('sk_test_not_a_key')
