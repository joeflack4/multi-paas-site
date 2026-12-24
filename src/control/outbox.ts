// Writes what Control has to be told. Each function takes the connection of the transaction
// that changes what it tells about, so that neither happens without the other.
import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Db as AnyDb } from '../db.js'
import type { Mode } from '../payments/types.js'
import { planStateFor } from '../payments/plan.js'
import type { SiteDelete, SitePayment, SiteRequest } from './contract.js'

type Db = pg.PoolClient
type Payment = SitePayment['payment']

/** Longer than a send can take, so that no other server sends the same row meanwhile. A delete also waits this long,
 * so that a message that was on its way when the data was deleted can't arrive after it */
export const LEASE_SECONDS = 30

const hex = () => randomBytes(16).toString('hex')
const hash = (plan: string | null, payment: Payment | null) =>
  createHash('sha256').update(JSON.stringify([plan, payment])).digest('hex')

const STATUS: Record<string, Payment['status']> = {
  active: 'paid',
  trialing: 'trial',
  past_due: 'failed',
  unpaid: 'failed',
}

/** Held until commit, so that rows of one account become visible in the order of their ids */
const lock = (db: Db, userId: string) => db.query('select pg_advisory_xact_lock(hashtext($1))', [`control:${userId}`])

async function paymentFor(db: Db, userId: string, mode: Mode): Promise<Payment | null> {
  // The subscription that counts: a paid one before a failed one before the rest
  const { rows } = await db.query<{ customer: string; id: string | null; status: string | null; ends: Date | null }>(
    `select c.customer_id as customer, s.id, s.status, s.ends_at as ends
     from payment_customers c left join subscriptions s using (customer_id)
     where c.user_id = $1 and c.mode = $2
     order by case when s.status in ('active', 'trialing') and s.plan is not null then 0
                   when s.status in ('past_due', 'unpaid') then 1 else 2 end,
              s.updated_at desc nulls last
     limit 1`,
    [userId, mode],
  )
  const row = rows[0]
  if (!row) return null
  let status = STATUS[row.status ?? ''] ?? 'none'
  // A price that isn't one of our plans, as on our own pages
  if (status === 'paid' || status === 'trial') {
    if ((await planStateFor(db, userId, mode)).state !== 'paid') status = 'none'
  }
  return {
    provider: mode === 'standin' ? 'standin' : 'stripe',
    customer_ref: row.customer,
    subscription_ref: row.id,
    status,
    mode,
    ends_at: status === 'none' ? null : (row.ends?.toISOString() ?? null),
  }
}

async function insertRequest(
  db: Db,
  userId: string,
  mode: Mode,
  what: Pick<SiteRequest, 'request_id' | 'kind' | 'node' | 'created_at'>,
  nodeId: string | null,
) {
  const { rows } = await db.query<{ email: string }>('select email from "user" where id = $1', [userId])
  const payment = await paymentFor(db, userId, mode)
  const plan = (await planStateFor(db, userId, mode)).planId
  const body: SiteRequest = {
    ...what,
    customer_id: userId,
    company: null,
    contact_name: null,
    // From the invitation, and the link to it was sent only there
    contact_email: rows[0]!.email,
    contact_email_verified: true,
    plan,
    payment,
    terms_version: null,
  }
  await db.query(
    `insert into control_outbox (user_id, kind, body, new_customer, node_id, payment_hash)
     values ($1, 'request', $2, $3, $4, $5)`,
    [userId, JSON.stringify(body), what.kind === 'new_customer', nodeId, hash(plan, payment)],
  )
}

/** Tells about the account itself, if that hasn't been done yet */
export async function queueCustomer(db: Db, userId: string, mode: Mode) {
  await lock(db, userId)
  const done = await db.query('select 1 from control_outbox where user_id = $1 and new_customer', [userId])
  if (done.rowCount) return false
  const { rows } = await db.query<{ made: Date }>('select "createdAt" as made from "user" where id = $1', [userId])
  if (!rows[0]) return false
  const what = { request_id: hex(), kind: 'new_customer' as const, node: null, created_at: rows[0].made.toISOString() }
  await insertRequest(db, userId, mode, what, null)
  return true
}

export async function queueNode(db: Db, userId: string, mode: Mode, nodeId: string) {
  await queueCustomer(db, userId, mode)
  const { rows } = await db.query(
    `select name, purpose, expected_use, data_location, sensitive_data, created_at
     from node_requests where id = $1 and user_id = $2`,
    [nodeId, userId],
  )
  const node = rows[0]
  const what = {
    request_id: nodeId.replaceAll('-', ''),
    kind: 'new_node' as const,
    node: {
      name: node.name,
      region: node.data_location,
      use: node.purpose,
      expected_use: node.expected_use,
      sensitive_data: node.sensitive_data,
    },
    created_at: (node.created_at as Date).toISOString(),
  }
  await insertRequest(db, userId, mode, what, nodeId)
}

/** Only when what we would say differs from what was last said or queued */
export async function queuePayment(db: Db, userId: string, mode: Mode) {
  await queueCustomer(db, userId, mode)
  const payment = await paymentFor(db, userId, mode)
  if (!payment) return
  const plan = (await planStateFor(db, userId, mode)).planId
  const last = await db.query<{ payment_hash: string }>(
    `select payment_hash from control_outbox where user_id = $1 and kind <> 'delete' and refused is null
     order by id desc limit 1`,
    [userId],
  )
  if (last.rows[0]?.payment_hash === hash(plan, payment)) return
  const body: SitePayment = { event_id: hex(), customer_id: userId, plan, payment, at: new Date().toISOString() }
  await db.query(
    "insert into control_outbox (user_id, kind, body, payment_hash) values ($1, 'payment', $2, $3)",
    [userId, JSON.stringify(body), hash(plan, payment)],
  )
}

// A delete row holds no personal data. Its payment_hash says nothing, so it's empty.

/** For a deleted account. Call it after the account's row is deleted: others lock that row before this lock */
export async function queueDelete(db: Db, userId: string) {
  await lock(db, userId)
  // They hold personal data, sent or not
  await db.query('delete from control_outbox where user_id = $1', [userId])
  const body: SiteDelete = { delete_id: hex(), customer_id: userId, request_id: null, at: new Date().toISOString() }
  await db.query(
    `insert into control_outbox (user_id, kind, body, payment_hash, next_try_at)
     values ($1, 'delete', $2, '', clock_timestamp() + make_interval(secs => $3))`,
    [userId, JSON.stringify(body), LEASE_SECONDS],
  )
}

/** Runs `deletion`, which deletes node requests and returns their id and user_id, and writes a delete row for each
 * in the same step. Their own rows go with them, by node_id */
export const deleteRequests = (db: AnyDb, deletion: string, values: unknown[]) =>
  db.query(
    `with gone as (${deletion})
     insert into control_outbox (user_id, kind, body, payment_hash, next_try_at)
     select user_id, 'delete', jsonb_build_object(
         'delete_id', replace(gen_random_uuid()::text, '-', ''), 'customer_id', user_id,
         'request_id', replace(id::text, '-', ''),
         'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
       '', clock_timestamp() + make_interval(secs => $${values.length + 1})
     from gone`,
    [...values, LEASE_SECONDS],
  )
