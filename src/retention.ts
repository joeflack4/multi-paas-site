// Discards old data, as the privacy notice promises. The notice's page shows the times from here.
// Cloud Run runs nothing between requests, so a workflow asks for it each day: .github/workflows/clean-up.yml
import { deleteRequests } from './control/outbox.js'
import { transaction, type Db, type Pool } from './db.js'
import { ONGOING } from './payments/types.js'

/** How long a sign-in lasts */
export const SIGNED_IN_DAYS = 7
export const SESSION_DAYS = 30
export const INVITE_DAYS = 30
export const REQUEST_YEARS = 2
export const KNOWN_DAYS = 90
/** How long we keep that Control was told to delete something */
const TOLD_DAYS = 30

const RULES: Record<string, (db: Db) => Promise<{ rowCount: number | null }>> = {
  sessions: (db) => db.query(`delete from session where "createdAt" < now() - interval '${SESSION_DAYS} days' or "expiresAt" < now()`),
  // Used ones too: the account has the email then
  invites: (db) => db.query(`delete from invites where least(used_at, expires_at) < now() - interval '${INVITE_DAYS} days'`),
  // With them go their rows for Control, which is told to delete its copy. A client who still pays keeps theirs
  requests: (db) =>
    deleteRequests(
      db,
      `delete from node_requests r where updated_at < now() - interval '${REQUEST_YEARS} years'
         and not exists (select 1 from last_contact l
           where l.user_id = r.user_id and l.at >= now() - interval '${REQUEST_YEARS} years')
         and not exists (select 1 from subscriptions s join payment_customers c using (customer_id)
           where c.user_id = r.user_id and s.status = any($1))
       returning r.id, r.user_id`,
      [ONGOING],
    ),
  // What Control refused isn't sent again, but its body still holds what someone wrote
  refused: (db) =>
    db.query(
      `update control_outbox set body = '{}' where refused is not null and body <> '{}' and created_at < now() - interval '30 days'`,
    ),
  // Only once sent: an unsent one stays until Control has it
  told: (db) => db.query(`delete from control_outbox where kind = 'delete' and sent_at < now() - interval '${TOLD_DAYS} days'`),
  limits: (db) => db.query("delete from rate_limits where window_start < now() - interval '2 days'"),
  known: (db) => db.query(`delete from known_sign_ins where at < now() - interval '${KNOWN_DAYS} days'`),
}

/** Call it for each sign-in, sign-up and request */
export const contact = (db: Db, userId: string) =>
  db.query('insert into last_contact (user_id) values ($1) on conflict (user_id) do update set at = now()', [userId])

/** Runs at most once in 20 hours, unless the last one failed. Throws when it fails */
export async function cleanUp(pool: Pool, log: (line: string) => void = console.log) {
  const claimed = await pool.query(
    `insert into clean_ups (started_at) values (now())
     on conflict (id) do update set started_at = now(), ended_at = null
       where clean_ups.ended_at < now() - interval '20 hours'
         or (clean_ups.ended_at is null and clean_ups.started_at < now() - interval '1 minute')`,
  )
  if (claimed.rowCount) {
    const counts: Record<string, number> = {}
    await transaction(pool, async (db) => {
      for (const [name, rule] of Object.entries(RULES)) counts[name] = (await rule(db)).rowCount ?? 0
      await db.query('update clean_ups set ended_at = now()')
    })
    log(JSON.stringify({ discarded: counts }))
  }
  const { rows } = await pool.query<{ at: Date | null }>('select ended_at as at from clean_ups')
  return rows[0]?.at ?? null
}
