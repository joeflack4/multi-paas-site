// A stand-in for MultiPaaS Control that follows the contract: it checks every pass and every body.
import { createHash, createPublicKey, generateKeyPairSync, verify, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SiteDelete, SitePayment, SiteRequest, SiteRequestState } from '../src/control/contract.js'

export interface Arrived {
  token: string
  method: string
  path: string
  body: string
  use: string
}

/** The claims when the pass is right, else null */
export function checkPass(arrived: Arrived, keys: Record<string, KeyObject>, now: number) {
  const parts = arrived.token.split('.')
  if (parts.length !== 3) return null
  const [head, payload, signature] = parts as [string, string, string]
  const read = (part: string) => {
    try {
      return JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>
    } catch {
      return null
    }
  }
  const header = read(head)
  if (!header || header.alg !== 'EdDSA' || 'crit' in header || typeof header.kid !== 'string') return null
  const key = keys[header.kid]
  if (!key || !verify(null, Buffer.from(`${head}.${payload}`), key, Buffer.from(signature, 'base64url'))) return null
  const claims = read(payload)
  if (!claims) return null
  const { iat, exp, jti } = claims
  const right =
    claims.iss === 'multipaas-site' &&
    claims.aud === 'multipaas-control' &&
    typeof iat === 'number' &&
    typeof exp === 'number' &&
    exp > now &&
    exp > iat &&
    exp - iat <= 60 &&
    iat <= now + 30 &&
    typeof jti === 'string' &&
    /^[0-9a-f]{32}$/.test(jti) &&
    claims.use === arrived.use &&
    claims.method === arrived.method &&
    claims.path === arrived.path &&
    claims.body_sha256 === createHash('sha256').update(arrived.body).digest('hex')
  return right ? (claims as { jti: string; iat: number; exp: number }) : null
}

export const publicKey = (raw: string) => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw }, format: 'jwk' })

type State = Omit<SiteRequestState, 'request_id'>

export async function fakeControl() {
  const pair = generateKeyPairSync('ed25519')
  const keys = { k1: pair.publicKey }
  const used = new Set<string>()
  const requests = new Map<string, { body: SiteRequest; state: State }>()
  const payments = new Map<string, SitePayment>()
  const deletes = new Map<string, SiteDelete>()
  /** Ids of deleted requests: they stay, so that none comes again as something new */
  const gone = new Set<string>()
  /** Everything that arrived with a right pass and body, in order, repeats too */
  const calls: { method: string; path: string; body: any }[] = []
  const behaviour = {
    /** Cuts every connection without an answer */
    down: false,
    /** Does the work, then cuts the connection: the answer is lost */
    lose: false,
    delay: 0,
    /** Answers this instead, for every call or only those that `when` picks */
    fail: null as null | { status: number; code: string; when?: (body: any) => boolean },
  }
  let tries = 0

  async function handle(request: IncomingMessage, response: ServerResponse) {
    tries++
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    if (behaviour.delay) await new Promise((resolve) => setTimeout(resolve, behaviour.delay))
    if (behaviour.down) return request.socket.destroy()

    const send = (status: number, answer: object) => {
      if (behaviour.lose) return request.socket.destroy()
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
    }
    const refuse = (status: number, code: string, more = {}) => send(status, { error: code, code, ...more })
    const path = request.url!
    const method = request.method!
    const use = method === 'GET' ? 'state' : 'request'
    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
    const claims = checkPass({ token, method, path, body: raw.toString(), use }, keys, Date.now() / 1000)
    if (!claims || used.has(claims.jti)) return refuse(401, 'wrong_pass')
    used.add(claims.jti)
    if (raw.length > 32 * 1024) return refuse(413, 'too_long')
    const body = method === 'POST' ? JSON.parse(raw.toString()) : null
    const fail = behaviour.fail
    if (fail && (!fail.when || fail.when(body))) return refuse(fail.status, fail.code)

    const answer = (id: string) => ({ request_id: id, ...requests.get(id)!.state })
    if (method === 'GET') {
      const id = path.match(/^\/intake\/v1\/site\/requests\/([0-9a-f]{32})$/)?.[1]
      if (!id || !requests.has(id)) return refuse(404, 'not_found')
      calls.push({ method, path, body })
      return send(200, answer(id))
    }
    const schema = {
      '/intake/v1/site/requests': SiteRequest,
      '/intake/v1/site/payment': SitePayment,
      '/intake/v1/site/delete': SiteDelete,
    }[path]
    if (!schema) return refuse(404, 'not_found')
    const parsed = schema.safeParse(body)
    if (!parsed.success) return refuse(422, 'invalid', { fields: parsed.error.issues.map((issue) => issue.path.join('.')) })
    calls.push({ method, path, body })
    if ('delete_id' in parsed.data) {
      const wish = parsed.data
      const before = deletes.get(wish.delete_id)
      if (before && JSON.stringify(before) !== JSON.stringify(wish)) return refuse(409, 'different')
      deletes.set(wish.delete_id, wish)
      for (const [id, { body }] of requests) {
        if (body.customer_id !== wish.customer_id || (wish.request_id && wish.request_id !== id)) continue
        requests.delete(id)
        gone.add(id)
      }
      for (const [id, event] of payments) if (!wish.request_id && event.customer_id === wish.customer_id) payments.delete(id)
      return send(200, { delete_id: wish.delete_id, taken: true })
    }
    if ('event_id' in parsed.data) {
      const event = parsed.data
      if (![...requests.values()].some((request) => request.body.customer_id === event.customer_id)) return refuse(404, 'not_found')
      const before = payments.get(event.event_id)
      if (before && JSON.stringify(before) !== JSON.stringify(event)) return refuse(409, 'different')
      payments.set(event.event_id, event)
      return send(before ? 200 : 201, { event_id: event.event_id, taken: true })
    }
    const id = parsed.data.request_id
    if (gone.has(id)) return refuse(409, 'different')
    const known = requests.get(id)
    if (known) {
      if (JSON.stringify(known.body) !== JSON.stringify(parsed.data)) return refuse(409, 'different')
      return send(200, answer(id))
    }
    const state: State = { state: 'received', updated_at: new Date().toISOString(), message: '', node_url: null }
    requests.set(id, { body: parsed.data, state })
    return send(201, answer(id))
  }

  const server = createServer((request, response) => void handle(request, response).catch(() => request.socket.destroy()))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const privateKey = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')

  return {
    url,
    behaviour,
    calls,
    requests,
    payments,
    deletes,
    tries: () => tries,
    env: { CONTROL_URL: url, CONTROL_SIGNING_KEY: privateKey, CONTROL_KEY_ID: 'k1' },
    privateKey,
    set(id: string, change: Partial<State>) {
      Object.assign(requests.get(id.replaceAll('-', ''))!.state, change, { updated_at: new Date().toISOString() })
    },
    stop() {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}
