import { randomBytes } from 'node:crypto'
import Stripe from 'stripe'
import { transaction, type Pool } from '../db.js'
import { findPlan, type Plan } from '../plans.js'
import { findCustomer, lockAccount, saveCustomer, setOpenCheckout } from './customers.js'
import { ONGOING, type Payments } from './types.js'
import { handleWebhook } from './webhook.js'

const id = (prefix: string) => `${prefix}_standin_${randomBytes(12).toString('hex')}`

export type PortalAnswer = 'cancel' | 'resume' | 'fail'

/** A Stripe that lives in our own database, for trying the whole flow without keys and without money */
export interface Standin extends Payments {
  mode: 'standin'
  /** The plan of an open checkout page that is this account's, else null */
  checkoutPlan(userId: string, checkoutId: string): Promise<Plan['id'] | null>
  answerCheckout(userId: string, checkoutId: string, answer: 'pay' | 'cancel'): Promise<boolean>
  hasCustomer(userId: string): Promise<boolean>
  answerPortal(userId: string, answer: PortalAnswer): Promise<boolean>
}

export function createStandin(pool: Pool): Standin {
  // Only used to sign and check messages: it never calls Stripe
  const { webhooks } = new Stripe('sk_test_standin_not_a_key')
  const secret = `whsec_${randomBytes(32).toString('hex')}`

  /** Sends a message like Stripe's, through the same checks as Stripe's */
  async function send(type: string, object: object) {
    const event = { id: id('evt'), object: 'event', type, livemode: false, data: { object } }
    const payload = JSON.stringify(event)
    await handleWebhook(pool, standin, payload, webhooks.generateTestHeaderString({ payload, secret }))
  }

  const standin: Standin = {
    mode: 'standin',

    startCheckout({ userId, plan }) {
      return transaction(pool, async (db) => {
        await lockAccount(db, userId)
        const customer =
          (await findCustomer(db, userId, 'standin')) ?? (await saveCustomer(db, userId, 'standin', id('cus')))
        const ongoing = await db.query(
          'select 1 from standin_subscriptions where customer_id = $1 and status = any($2)',
          [customer.customerId, ONGOING],
        )
        if (ongoing.rowCount) return '/standin/portal'
        await db.query("update standin_checkouts set status = 'expired' where customer_id = $1 and status = 'open'", [
          customer.customerId,
        ])
        const checkoutId = id('cs')
        await db.query('insert into standin_checkouts (id, customer_id, plan) values ($1, $2, $3)', [
          checkoutId,
          customer.customerId,
          plan.id,
        ])
        await setOpenCheckout(db, userId, 'standin', checkoutId)
        return `/standin/checkout/${checkoutId}`
      })
    },

    async portalUrl(userId) {
      return (await standin.hasCustomer(userId)) ? '/standin/portal' : '/account/plan'
    },

    // Nothing is charged, and its rows go with the account
    async end() {},

    readEvent: (rawBody, signature) => webhooks.constructEvent(rawBody, signature, secret),

    async getSubscription(subscriptionId) {
      const { rows } = await pool.query(
        'select customer_id, plan, status, cancel_at_period_end, period_ends_at from standin_subscriptions where id = $1',
        [subscriptionId],
      )
      const row = rows[0]
      if (!row) throw new Error('No such stand-in subscription')
      return {
        id: subscriptionId,
        customerId: row.customer_id,
        status: row.status,
        plan: findPlan(row.plan)?.id ?? null,
        endsAt: row.cancel_at_period_end ? row.period_ends_at : null,
        periodEndsAt: row.period_ends_at,
      }
    },

    async checkoutPlan(userId, checkoutId) {
      const { rows } = await pool.query<{ plan: Plan['id'] }>(
        `select k.plan from standin_checkouts k join payment_customers c using (customer_id)
         where k.id = $1 and c.user_id = $2 and c.mode = 'standin' and k.status = 'open'`,
        [checkoutId, userId],
      )
      return rows[0]?.plan ?? null
    },

    async answerCheckout(userId, checkoutId, answer) {
      const paid = await transaction(pool, async (db) => {
        await lockAccount(db, userId)
        const { rows } = await db.query<{ customer_id: string; plan: string }>(
          `update standin_checkouts k set status = $3 from payment_customers c
           where k.id = $1 and k.status = 'open' and c.customer_id = k.customer_id and c.user_id = $2
             and c.mode = 'standin'
           returning k.customer_id, k.plan`,
          [checkoutId, userId, answer === 'pay' ? 'complete' : 'expired'],
        )
        const checkout = rows[0]
        if (!checkout) return null
        if (answer === 'cancel') return { customer: checkout.customer_id, subscription: null }
        const subscription = id('sub')
        await db.query(
          `insert into standin_subscriptions (id, customer_id, plan, status, period_ends_at)
           values ($1, $2, $3, 'active', now() + interval '1 month')`,
          [subscription, checkout.customer_id, checkout.plan],
        )
        return { customer: checkout.customer_id, subscription }
      })
      if (!paid) return false
      if (paid.subscription) await send('checkout.session.completed', { id: checkoutId, ...paid })
      return true
    },

    async hasCustomer(userId) {
      return Boolean(await findCustomer(pool, userId, 'standin'))
    },

    async answerPortal(userId, answer) {
      const change = {
        cancel: 'cancel_at_period_end = true',
        resume: "cancel_at_period_end = false, status = 'active'",
        fail: "status = 'past_due'",
      }[answer]
      const { rows } = await pool.query<{ id: string; customer: string }>(
        `update standin_subscriptions s set ${change} from payment_customers c
         where c.customer_id = s.customer_id and c.user_id = $1 and c.mode = 'standin' and s.status = any($2)
         returning s.id, s.customer_id as customer`,
        [userId, ONGOING],
      )
      const changed = rows[0]
      if (!changed) return false
      if (answer === 'fail') {
        const parent = { subscription_details: { subscription: changed.id } }
        await send('invoice.payment_failed', { customer: changed.customer, parent })
      } else {
        await send('customer.subscription.updated', changed)
      }
      return true
    },
  }
  return standin
}
