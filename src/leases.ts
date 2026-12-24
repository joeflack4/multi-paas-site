// A lock kept in the database, for work that waits on others: no connection or transaction stays open meanwhile.
// It runs out after a time, so that a server that stops can't keep it.
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type pg from 'pg'
import type { Pool } from './db.js'

export class LeaseLost extends Error {
  name = 'LeaseLost'
}

export class LeaseBusy extends Error {
  name = 'LeaseBusy'
}

/** The token that gives it back, or null when someone else has it */
export async function tryLease(pool: Pool, key: string, seconds: number) {
  const token = randomUUID()
  const { rowCount } = await pool.query(
    `insert into leases (key, token, until) values ($1, $2, now() + make_interval(secs => $3))
     on conflict (key) do update set token = excluded.token, until = excluded.until where leases.until < now()`,
    [key, token, seconds],
  )
  return rowCount ? token : null
}

export async function waitForLease(pool: Pool, key: string, seconds: number, wait = 10_000) {
  const end = Date.now() + wait
  for (;;) {
    const token = await tryLease(pool, key, seconds)
    if (token) return token
    if (Date.now() >= end) throw new LeaseBusy('Busy')
    await sleep(200)
  }
}

/** Never fails: a lease that can't be given back runs out */
export async function releaseLease(pool: Pool, key: string, token: string) {
  await pool.query('delete from leases where key = $1 and token = $2', [key, token]).catch(() => {})
}

/** Inside a transaction: throws unless the lease is still ours, and keeps it so until the commit */
export async function holdLease(db: pg.PoolClient, key: string, token: string) {
  const { rowCount } = await db.query('select 1 from leases where key = $1 and token = $2 for update', [key, token])
  if (!rowCount) throw new LeaseLost('The lease ran out')
}
