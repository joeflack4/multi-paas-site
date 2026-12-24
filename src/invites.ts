import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Db } from './db.js'

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export async function createInvite(db: Db, email: string) {
  const address = z.email().max(254).parse(email.trim().toLowerCase())
  const token = randomBytes(32).toString('base64url')
  await db.query("insert into invites (token_hash, email, expires_at) values ($1, $2, now() + interval '14 days')", [
    hash(token),
    address,
  ])
  return token
}

/** The invitation's email, or null when it's unknown, used or expired */
export async function findInvite(db: Db, token: string) {
  const { rows } = await db.query<{ email: string }>(
    'select email from invites where token_hash = $1 and used_at is null and expires_at > now()',
    [hash(token)],
  )
  return rows[0]?.email ?? null
}

/** Marks it used in one step, so that two uses at the same time give it to only one */
export async function claimInvite(db: Db, token: string) {
  const { rows } = await db.query<{ email: string }>(
    'update invites set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning email',
    [hash(token)],
  )
  return rows[0]?.email ?? null
}

export async function releaseInvite(db: Db, token: string) {
  await db.query('update invites set used_at = null where token_hash = $1', [hash(token)])
}
