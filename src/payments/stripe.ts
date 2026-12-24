import type Stripe from 'stripe'
import type { Pool } from '../db.js'
import { releaseLease, tryLease } from '../leases.js'
import { PLANS, findPlan, type Plan } from '../plans.js'
import { findCustomer, saveCustomer, setOpenCheckout } from './customers.js'
import {
  CHECKOUT_SECONDS,
  CheckoutBusy,
  checkoutLease,
  lookupKey,
  ONGOING,
  type Payments,
  type Subscription,
} from './types.js'

/** The parts of the Stripe client that we use */
export interface StripeClient {
  customers: Pick<Stripe['customers'], 'create'>
  prices: Pick<Stripe['prices'], 'list'>
  checkout: { sessions: Pick<Stripe['checkout']['sessions'], 'create' | 'expire'> }
  subscriptions: Pick<Stripe['subscriptions'], 'list' | 'retrieve' | 'cancel'>
  billingPortal: {
    sessions: Pick<Stripe['billingPortal']['sessions'], 'create'>
    configurations: Pick<Stripe['billingPortal']['configurations'], 'list'>
  }
  webhooks: Pick<Stripe['webhooks'], 'constructEvent'>
}

export class PriceMismatch extends Error {
  name = 'PriceMismatch'
}

const date = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null)

// Also by metadata: after a price change, an old price no longer has the lookup key.
function planOf(price: Stripe.Price): Plan['id'] | null {
  const byKey = PLANS.find((plan) => lookupKey(plan.id) === price.lookup_key)
  return byKey?.id ?? findPlan(price.metadata?.multipaas_plan)?.id ?? null
}

export function toSubscription(subscription: Stripe.Subscription): Subscription {
  const items = subscription.items.data
  const item = items.find((entry) => planOf(entry.price)) ?? items[0]
  const periodEndsAt = date(item?.current_period_end)
  return {
    id: subscription.id,
    customerId: typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
    status: subscription.status,
    plan: item ? planOf(item.price) : null,
    endsAt: date(subscription.cancel_at) ?? (subscription.cancel_at_period_end ? periodEndsAt : null),
    periodEndsAt,
  }
}

export function createStripePayments(options: {
  client: StripeClient
  pool: Pool
  mode: 'test' | 'live'
  webhookSecret: string
  appUrl: string
}): Payments {
  const { client, pool, mode, webhookSecret, appUrl } = options

  async function portalFor(customerId: string) {
    const configurations = await client.billingPortal.configurations.list({ active: true, limit: 100 })
    const ours = configurations.data.find((entry) => entry.metadata?.multipaas === 'portal')
    const session = await client.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${appUrl}/account/plan`,
      ...(ours ? { configuration: ours.id } : {}),
    })
    return session.url
  }

  async function priceFor(plan: Plan) {
    const prices = await client.prices.list({ lookup_keys: [lookupKey(plan.id)], active: true, limit: 1 })
    const price = prices.data[0]
    const same =
      price &&
      price.currency === 'usd' &&
      plan.usdPerMonth !== null &&
      price.unit_amount === plan.usdPerMonth * 100 &&
      price.recurring?.interval === 'month' &&
      price.recurring.interval_count === 1
    // Never charge an amount other than the one that our page shows
    if (!same) throw new PriceMismatch(`Stripe's price for ${plan.id} is missing or differs from plans.ts`)
    return price
  }

  async function closePage(checkoutId: string | null) {
    if (!checkoutId) return
    try {
      await client.checkout.sessions.expire(checkoutId)
    } catch (error) {
      // Stripe's answer for a page that is already expired or complete
      if ((error as { type?: string }).type !== 'StripeInvalidRequestError') throw error
    }
  }

  const subscriptionsOf = async (customerId: string) =>
    (await client.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })).data

  async function cancelAll(customerId: string) {
    for (const { id, status } of await subscriptionsOf(customerId)) {
      // No proration and no last invoice, which is Stripe's default: nothing is refunded
      if (status !== 'canceled' && status !== 'incomplete_expired') await client.subscriptions.cancel(id)
    }
  }

  async function checkout({ userId, email, plan }: Parameters<Payments['startCheckout']>[0]) {
    let customer = await findCustomer(pool, userId, mode)
    if (!customer) {
      // No fixed idempotency key: Stripe would repeat a saved error for a day. A lost answer
      // leaves an unused, empty customer in Stripe, which is harmless
      const created = await client.customers.create({ email, metadata: { user_id: userId } })
      customer = await saveCustomer(pool, userId, mode, created.id)
    }

    // Close the earlier page first. If it was paid just now, the list below shows that.
    await closePage(customer.openCheckoutId)
    // Ask Stripe, not our table: a payment's message may not have arrived yet
    const existing = await subscriptionsOf(customer.customerId)
    if (existing.some((entry) => ONGOING.includes(entry.status))) return portalFor(customer.customerId)

    const price = await priceFor(plan)
    const session = await client.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.customerId,
      line_items: [{ price: price.id, quantity: 1 }],
      client_reference_id: userId,
      success_url: `${appUrl}/account/plan?from=checkout`,
      cancel_url: `${appUrl}/account/plan?from=cancelled`,
    })
    if (!session.url) throw new Error('Stripe gave no checkout address')
    await setOpenCheckout(pool, userId, mode, session.id)
    return session.url
  }

  return {
    mode,

    /** One checkout at a time for each account */
    async startCheckout(order) {
      const key = checkoutLease(mode, order.userId)
      const token = await tryLease(pool, key, CHECKOUT_SECONDS)
      if (!token) throw new CheckoutBusy('Busy')
      try {
        return await checkout(order)
      } finally {
        await releaseLease(pool, key, token)
      }
    },

    async portalUrl(userId) {
      const customer = await findCustomer(pool, userId, mode)
      return customer ? portalFor(customer.customerId) : '/account/plan'
    },

    async end(userId) {
      const customer = await findCustomer(pool, userId, mode)
      if (!customer) return
      await closePage(customer.openCheckoutId)
      await cancelAll(customer.customerId)
      // Again: the page may have been paid just before it was closed
      await cancelAll(customer.customerId)
    },

    readEvent: (rawBody, signature) => client.webhooks.constructEvent(rawBody, signature, webhookSecret),

    getSubscription: async (id) => toSubscription(await client.subscriptions.retrieve(id)),
  }
}
