// The link to MultiPaaS Control: sends what the outbox holds, and asks how requests are going.
// Cloud Run runs nothing between requests, so visits send too, besides the timer.
import type { Config } from '../config.js'
import { transaction, type Pool } from '../db.js'
import type { Mode } from '../payments/types.js'
import { SiteDeleteTaken, SitePaymentTaken, SiteRequestState } from './contract.js'
import { LEASE_SECONDS, queueCustomer } from './outbox.js'
import { signPass } from './sign.js'

const PATH = '/intake/v1/site'
const TIMEOUT = 5000
const MAX_ANSWER = 64 * 1024
const VISITOR_WAIT = 2000
const DOWN_FOR = 30_000
const PAGE_EVERY = 15_000
const TIMER = 30_000
const RETRY_MINUTES = [1, 5, 15, 60]
const PER_PASS = 20
const PATHS = { request: 'requests', payment: 'payment', delete: 'delete' }
/** Different, too long, invalid: the same message can't succeed later. Anything else, such as a 404 from a Control
 * that doesn't take these in yet, is tried again, so that no request is lost */
const REFUSED = [409, 413, 422]

interface Row {
  id: string
  kind: keyof typeof PATHS
  body: string
  tries: number
}

export type ControlLink = ReturnType<typeof createControlLink>

export function createControlLink(pool: Pool, config: Config, log: (line: string) => void = console.log) {
  const control = config.control
  const running = new Set<Promise<void>>()
  let downUntil = 0
  let pageSent = 0
  let timer: NodeJS.Timeout | undefined
  let stopped = false

  // Only the kind, status and a code: a message or a body could hold what someone typed
  const report = (what: string, kind: string, status?: number, code?: string) =>
    log(JSON.stringify({ control: what, kind, status, code }))

  const down = () => (downUntil = Date.now() + DOWN_FOR)

  /** Status 0: no usable answer */
  async function call(method: 'GET' | 'POST', path: string, body: string, use: 'request' | 'state') {
    try {
      const response = await fetch(control!.url + path, {
        method,
        headers: {
          authorization: `Bearer ${signPass(control!, { method, path, body, use })}`,
          ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
        },
        body: method === 'POST' ? body : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT),
      })
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.length
        if (size > MAX_ANSWER) return { status: 0, answer: null }
        chunks.push(chunk)
      }
      let answer: unknown = null
      try {
        answer = JSON.parse(Buffer.concat(chunks).toString())
      } catch {
        // Not JSON
      }
      return { status: response.status, answer }
    } catch {
      return { status: 0, answer: null }
    }
  }

  const codeOf = (answer: unknown, status: number) => {
    const code = (answer as { code?: unknown } | null)?.code
    return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : `http_${status}`
  }

  /** The oldest unsent row of some account that is due, leased to us. No transaction stays open. A delete doesn't wait
   * for earlier rows, which could be stuck for ever on one of Control's limits: its own wait is enough */
  async function claim() {
    const { rows } = await pool.query<Row>(
      `update control_outbox set next_try_at = now() + make_interval(secs => $1)
       where id = (
         select o.id from control_outbox o
         where o.sent_at is null and o.refused is null and o.next_try_at <= now()
           and (o.kind = 'delete' or not exists (select 1 from control_outbox e
             where e.user_id = o.user_id and e.id < o.id and e.sent_at is null and e.refused is null))
         order by o.next_try_at, o.id limit 1 for update skip locked)
       returning id, kind, body::text as body, tries`,
      [LEASE_SECONDS],
    )
    return rows[0]
  }

  /** False: Control isn't answering, so there's no point in trying more now */
  async function deliver(row: Row) {
    const { status, answer } = await call('POST', `${PATH}/${PATHS[row.kind]}`, row.body, 'request')
    let ok = status === 200 || status === 201
    if (ok) {
      const sent = JSON.parse(row.body)
      const state = SiteRequestState.safeParse(answer)
      const taken = SitePaymentTaken.safeParse(answer)
      const deleted = SiteDeleteTaken.safeParse(answer)
      ok = {
        request: state.success && state.data.request_id === sent.request_id,
        payment: taken.success && taken.data.event_id === sent.event_id,
        delete: deleted.success && deleted.data.delete_id === sent.delete_id,
      }[row.kind]
    }
    if (ok) {
      downUntil = 0
      await pool.query("update control_outbox set sent_at = now(), body = '{}' where id = $1", [row.id])
      return true
    }
    const code = codeOf(answer, status)
    // Control doesn't know the customer, because it refused their first message. The next request tells it all again
    const unknown = row.kind === 'payment' && status === 404 && code === 'not_found'
    // A delete is never given up
    if (row.kind !== 'delete' && (REFUSED.includes(status) || unknown)) {
      await pool.query('update control_outbox set refused = $2, tries = tries + 1 where id = $1', [row.id, code])
      report('refused', row.kind, status, code)
      return true
    }
    down()
    const minutes = RETRY_MINUTES[Math.min(row.tries, RETRY_MINUTES.length - 1)]!
    await pool.query(
      'update control_outbox set tries = tries + 1, next_try_at = now() + make_interval(mins => $2) where id = $1',
      [row.id, minutes],
    )
    report('later', row.kind, status, status ? codeOf(answer, status) : 'no_answer')
    return false
  }

  /** Runs the work, never fails, and lets stop() wait for it */
  function track(kind: string, work: () => Promise<unknown>) {
    const done: Promise<void> = work().then(
      () => void running.delete(done),
      (error: Error) => {
        running.delete(done)
        report('failed', kind, undefined, (error as { code?: string }).code ?? error.name)
      },
    )
    running.add(done)
    return done
  }

  /** Sends what is due */
  function send() {
    if (!control || stopped) return Promise.resolve()
    return track('send', async () => {
      for (let i = 0; i < PER_PASS && !stopped; i++) {
        const row = await claim()
        if (!row || !(await deliver(row))) break
      }
    })
  }

  /** Waits a short while for work that a visitor's page depends on. Not at all while Control is down */
  async function briefly(work: Promise<void>) {
    if (Date.now() < downUntil) return
    let waited: NodeJS.Timeout | undefined
    const late = new Promise<boolean>((resolve) => (waited = setTimeout(resolve, VISITOR_WAIT, true)))
    if (await Promise.race([work.then(() => false), late])) down()
    clearTimeout(waited)
  }

  const soon = () => briefly(send())

  async function askFor(userId: string, id: string) {
    const requestId = id.replaceAll('-', '')
    const { status, answer } = await call('GET', `${PATH}/requests/${requestId}`, '', 'state')
    const state = SiteRequestState.safeParse(answer)
    if (status !== 200 || !state.success || state.data.request_id !== requestId) {
      if (!status || status >= 500) down()
      return report('unanswered', 'state', status, status ? codeOf(answer, status) : 'no_answer')
    }
    downUntil = 0
    // Postgres takes no null characters
    const note = state.data.message.replaceAll('\0', '') || null
    await pool.query(
      `update node_requests set status = $3, note = $4, node_url = $5, updated_at = now()
       where id = $1 and user_id = $2 and (status, note, node_url) is distinct from ($3, $4, $5)`,
      [id, userId, state.data.state, note, state.data.node_url],
    )
  }

  return {
    send,
    soon,

    /** After sign-up, which happens inside Better Auth, and for an account that was missed then */
    async customer(userId: string, mode: Mode) {
      let added = false
      await track('customer', async () => {
        added = await transaction(pool, (db) => queueCustomer(db, userId, mode))
      })
      if (added) await soon()
    },

    async pageView() {
      if (!control || Date.now() - pageSent < PAGE_EVERY) return
      pageSent = Date.now()
      await soon()
    },

    /** Asks how this account's open requests are going, or only one of them */
    async ask(userId: string, only?: string) {
      if (!control || stopped) return
      await briefly(
        track('state', async () => {
          // Claimed in one step, so that each request is asked about at most once a minute
          const { rows } = await pool.query<{ id: string }>(
            `update node_requests set control_asked_at = now() where id in (
               select r.id from node_requests r
               where r.user_id = $1 and ($2::text is null or r.id::text = $2)
                 and r.status not in ('ready', 'declined', 'cancelled')
                 and (r.control_asked_at is null or r.control_asked_at <= now() - interval '1 minute')
                 and exists (select 1 from control_outbox o where o.node_id = r.id and o.sent_at is not null)
               order by r.control_asked_at nulls first limit 5 for update skip locked)
             returning id`,
            [userId, only ?? null],
          )
          await Promise.all(rows.map((row) => askFor(userId, row.id)))
        }),
      )
    },

    start() {
      if (!control) return
      timer = setInterval(() => void send(), TIMER)
      timer.unref()
    },

    async stop() {
      stopped = true
      clearInterval(timer)
      await Promise.all(running)
    },
  }
}
