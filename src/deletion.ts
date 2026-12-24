// Deletes an account. In this order, so that nobody is charged after their account is gone
import { queueDelete } from './control/outbox.js'
import { transaction, type Pool } from './db.js'
import { holdLease, releaseLease, tryLease } from './leases.js'
import { LIMITS, type createLimiter } from './limits.js'
import { CHECKOUT_SECONDS, CheckoutBusy, checkoutLease, type Mode, type Payments } from './payments/types.js'

interface Deps {
  pool: Pool
  payments: Payments
  limiter: ReturnType<typeof createLimiter>
  log: (line: string) => void
}

/** False: the plan couldn't be ended, so nothing was deleted */
export async function deleteAccount({ pool, payments, limiter, log }: Deps, user: { id: string; email: string }) {
  const key = checkoutLease(payments.mode, user.id)
  // So that no payment page opens meanwhile
  const token = await tryLease(pool, key, CHECKOUT_SECONDS)
  if (!token) throw new CheckoutBusy('Busy')
  try {
    const others = await pool.query<{ mode: Mode }>(
      'select mode from payment_customers where user_id = $1 and mode <> $2',
      [user.id, payments.mode],
    )
    // We can't end a plan in another mode. A test one costs nothing, a real one does
    for (const { mode } of others.rows) log(JSON.stringify({ warning: 'customer in another mode', mode }))
    if (others.rows.some(({ mode }) => mode === 'live')) return false
    try {
      await payments.end(user.id)
    } catch (error) {
      const { name, code } = error as { name?: string; code?: string }
      log(JSON.stringify({ warning: 'plan not ended', error: name, code }))
      return false
    }
    await transaction(pool, async (db) => {
      await holdLease(db, key, token)
      await db.query('delete from invites where email = $1', [user.email])
      // Everything else about them goes with this row, but for what waits for Control
      await db.query('delete from "user" where id = $1', [user.id])
      await queueDelete(db, user.id)
      await db.query("delete from leases where key like 'checkout:%:' || $1", [user.id])
      await limiter.forget(db, [LIMITS.billing, LIMITS.nodes, LIMITS.deleteAccount], user.id)
    })
    return true
  } finally {
    await releaseLease(pool, key, token)
  }
}
