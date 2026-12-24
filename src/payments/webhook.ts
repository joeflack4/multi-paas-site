import type Stripe from 'stripe'
import { queuePayment } from '../control/outbox.js'
import { transaction, type Pool } from '../db.js'
import { holdLease, releaseLease, waitForLease } from '../leases.js'
import type { Payments } from './types.js'

// Longer than the work: one call to Stripe (at most two tries of 8 seconds) and short queries
const LEASE_SECONDS = 60

export class BadWebhook extends Error {
  name = 'BadWebhook'
}

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === 'string' ? value : value?.id)

function subjectOf(event: Stripe.Event) {
  switch (event.type) {
    case 'checkout.session.completed':
      return { customer: idOf(event.data.object.customer), subscription: idOf(event.data.object.subscription) }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      return { customer: idOf(event.data.object.customer), subscription: event.data.object.id }
    case 'invoice.paid':
    case 'invoice.payment_failed':
      return {
        customer: idOf(event.data.object.customer),
        subscription: idOf(event.data.object.parent?.subscription_details?.subscription),
      }
    default:
      return null
  }
}

/** Throws BadWebhook for a message that we refuse. Any other error means: send it again. */
export async function handleWebhook(pool: Pool, payments: Payments, rawBody: string | Buffer, signature: string) {
  let event: Stripe.Event
  try {
    event = payments.readEvent(rawBody, signature)
  } catch {
    throw new BadWebhook('signature')
  }
  if (event.livemode !== (payments.mode === 'live')) throw new BadWebhook('mode')

  const subject = subjectOf(event)
  const customer = subject?.customer
  const subscriptionId = subject?.subscription
  if (!customer || !subscriptionId) return

  const known = await pool.query<{ user_id: string }>(
    'select user_id from payment_customers where customer_id = $1 and mode = $2',
    [customer, payments.mode],
  )
  if (!known.rowCount) return

  // One message at a time for each customer, so that an older answer can't be saved over a newer one
  const key = `customer:${customer}`
  const token = await waitForLease(pool, key, LEASE_SECONDS)
  try {
    const done = await pool.query('select 1 from payment_events where id = $1', [event.id])
    if (done.rowCount) return
    // The message only says that something changed. What we save is how it is now.
    const now = await payments.getSubscription(subscriptionId)

    await transaction(pool, async (db) => {
      await holdLease(db, key, token)
      const fresh = await db.query('insert into payment_events (id, type) values ($1, $2) on conflict (id) do nothing', [
        event.id,
        event.type,
      ])
      if (!fresh.rowCount || now.customerId !== customer) return
      await db.query(
        `insert into subscriptions (id, customer_id, plan, status, ends_at, period_ends_at)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (id) do update set plan = $3, status = $4, ends_at = $5, period_ends_at = $6, updated_at = now()
         where subscriptions.customer_id = $2`,
        [now.id, now.customerId, now.plan, now.status, now.endsAt, now.periodEndsAt],
      )
      await queuePayment(db, known.rows[0]!.user_id, payments.mode)
    })
  } finally {
    await releaseLease(pool, key, token)
  }
}
