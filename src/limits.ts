import { createHmac } from 'node:crypto'
import type { Db } from './db.js'

export interface Rule {
  what: string
  max: number
  seconds: number
}

export const LIMITS = {
  signInPair: { what: 'sign-in', max: 10, seconds: 900 },
  signInAddress: { what: 'sign-in-address', max: 30, seconds: 900 },
  signInEmail: { what: 'sign-in-email', max: 50, seconds: 900 },
  signUp: { what: 'sign-up', max: 10, seconds: 3600 },
  // The same for opening an invitation, counted apart so that one sign-up doesn't use two
  openInvite: { what: 'sign-up-open', max: 10, seconds: 3600 },
  billing: { what: 'billing', max: 20, seconds: 3600 },
  nodes: { what: 'nodes', max: 10, seconds: 86_400 },
  badWebhook: { what: 'bad-webhook', max: 60, seconds: 60 },
} satisfies Record<string, Rule>

const KNOWN_DAYS = 90

export function createLimiter(db: Db, authSecret: string) {
  const key = createHmac('sha256', authSecret).update('rate-limits').digest()
  let cleaned = 0

  /** Counts one try. Returns 0 when it's allowed, else the seconds to wait. */
  return async function hit(rule: Rule, ...who: string[]) {
    const now = Date.now()
    if (now - cleaned > 600_000) {
      cleaned = now
      await db.query("delete from rate_limits where window_start < now() - interval '2 days'")
      await db.query(`delete from known_sign_ins where at < now() - interval '${KNOWN_DAYS} days'`)
    }
    const size = rule.seconds * 1000
    const start = Math.floor(now / size) * size
    const hashed = createHmac('sha256', key).update(JSON.stringify(who)).digest('base64url')
    const { rows } = await db.query<{ count: number }>(
      `insert into rate_limits (key, window_start, count) values ($1, $2, 1)
       on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count`,
      [`${rule.what}:${hashed}`, new Date(start)],
    )
    return rows[0]!.count > rule.max ? Math.max(1, Math.ceil((start + size - now) / 1000)) : 0
  }
}

/** Where an account has signed in rightly, lately. Such an address isn't stopped by the limit for the email alone */
export function createKnownSignIns(db: Db, authSecret: string) {
  const key = createHmac('sha256', authSecret).update('known-sign-ins').digest()
  const hashed = (email: string, address: string) =>
    createHmac('sha256', key).update(JSON.stringify([email, address])).digest('base64url')

  return {
    async add(email: string, address: string) {
      await db.query('insert into known_sign_ins (key) values ($1) on conflict (key) do update set at = now()', [
        hashed(email, address),
      ])
    },
    async has(email: string, address: string) {
      const { rowCount } = await db.query(
        `select 1 from known_sign_ins where key = $1 and at > now() - interval '${KNOWN_DAYS} days'`,
        [hashed(email, address)],
      )
      return Boolean(rowCount)
    },
  }
}
