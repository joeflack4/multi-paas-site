import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { planStateFor } from '../src/payments/plan.js'
import { createStripePayments, type StripeClient } from '../src/payments/stripe.js'
import { testApp, testDatabase, webhooks } from './helpers.js'

const SECRET = 'whsec_test'
const ENV = { STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET }
const PERIOD_END = 2_000_000_000

/** A Stripe that only remembers what it was asked */
function fakeStripe() {
  const calls: [string, ...unknown[]][] = []
  const subscriptions = new Map<string, Record<string, unknown>>()
  const price = { id: 'price_1', currency: 'usd', unit_amount: 4900, recurring: { interval: 'month', interval_count: 1 } }
  const state = { price, broken: false, expireError: null as null | Error }
  const call = <T>(name: string, result: T, ...args: unknown[]) => {
    calls.push([name, ...args])
    return Promise.resolve(result)
  }
  let customers = 0
  let sessions = 0
  const client = {
    customers: { create: (...args: unknown[]) => call('customer', { id: `cus_${randomUUID()}_${customers++}` }, ...args) },
    prices: { list: (args: unknown) => call('prices', { data: [state.price] }, args) },
    checkout: {
      sessions: {
        create: (args: unknown) => {
          const id = `cs_${++sessions}`
          return call('session', { id, url: `https://checkout.stripe.com/${id}` }, args)
        },
        expire: async (id: string) => {
          calls.push(['expire', id])
          if (state.expireError) throw state.expireError
        },
      },
    },
    subscriptions: {
      list: ({ customer }: { customer: string }) =>
        call('list', { data: [...subscriptions.values()].filter((entry) => entry.customer === customer) }),
      retrieve: async (id: string) => {
        if (state.broken) throw new Error('Stripe is down')
        return structuredClone(subscriptions.get(id))
      },
    },
    billingPortal: {
      sessions: { create: (args: unknown) => call('portal', { url: 'https://billing.stripe.com/p' }, args) },
      configurations: { list: () => call('configurations', { data: [{ id: 'bpc_1', metadata: { multipaas: 'portal' } }] }) },
    },
    webhooks,
  } as unknown as StripeClient

  function subscribe(id: string, customer: string, fields: Record<string, unknown> = {}) {
    const item = { current_period_end: PERIOD_END, price: { id: 'price_1', lookup_key: 'multipaas_starter_monthly' } }
    const base = { id, customer, status: 'active', cancel_at: null, cancel_at_period_end: false, items: { data: [item] } }
    subscriptions.set(id, { ...base, ...fields })
  }
  const named = (name: string) => calls.filter((entry) => entry[0] === name)
  return { client, calls, named, state, subscribe }
}

let database: Awaited<ReturnType<typeof testDatabase>>
let stripe: ReturnType<typeof fakeStripe>
let site: ReturnType<typeof testApp>
beforeAll(async () => void (database = await testDatabase()))
beforeEach(async () => {
  await database.pool.query('delete from rate_limits')
  stripe = fakeStripe()
  site = testApp(database, ENV, (pool) =>
    createStripePayments({
      client: stripe.client,
      pool,
      mode: 'test',
      webhookSecret: SECRET,
      appUrl: 'http://localhost:3300',
    }),
  )
})
afterAll(() => database.pool.end())

async function buyer() {
  const user = await site.signUp()
  const response = await site.post('/account/checkout', { plan: 'starter' }, user)
  expect(response.status).toBe(303)
  const { rows } = await database.pool.query('select customer_id from payment_customers where user_id = $1', [user.id])
  return { ...user, customer: rows[0].customer_id as string, sub: `sub_${randomUUID()}` }
}

const state = (userId: string) => planStateFor(database.pool, userId, 'test')

function deliver(
  type: string,
  object: object,
  options: { id?: string; livemode?: boolean; secret?: string; timestamp?: number; change?: boolean } = {},
) {
  const { id = `evt_${randomUUID()}`, livemode = false, secret = SECRET, timestamp, change } = options
  const payload = JSON.stringify({ id, type, livemode, data: { object } })
  const signature = webhooks.generateTestHeaderString({ payload, secret, timestamp })
  const headers = { 'stripe-signature': signature }
  const body = change ? payload.replace('"type"', '"type" ') : payload
  return site.request('POST', '/webhooks/stripe', { origin: null, headers }, body, 'application/json')
}
const about = (user: { sub: string; customer: string }) => ({ id: user.sub, customer: user.customer })

describe('checkout with Stripe', () => {
  it('sends Stripe the right things, and only the email and our id about a person', async () => {
    const user = await buyer()
    expect(stripe.named('customer')[0]!.slice(1)).toEqual([
      { email: user.email, metadata: { user_id: user.id } },
      { idempotencyKey: `multipaas-customer-test-${user.id}` },
    ])
    expect(stripe.named('prices')[0]![1]).toEqual({
      lookup_keys: ['multipaas_starter_monthly'],
      active: true,
      limit: 1,
    })
    expect(stripe.named('session')[0]![1]).toEqual({
      mode: 'subscription',
      customer: user.customer,
      line_items: [{ price: 'price_1', quantity: 1 }],
      client_reference_id: user.id,
      success_url: 'http://localhost:3300/account/plan?from=checkout',
      cancel_url: 'http://localhost:3300/account/plan?from=cancelled',
    })
  })

  it('makes one customer, and closes the earlier page even when it is closed already', async () => {
    const user = await buyer()
    stripe.state.expireError = Object.assign(new Error('Already complete'), { type: 'StripeInvalidRequestError' })
    expect((await site.post('/account/checkout', { plan: 'starter' }, user)).status).toBe(303)
    expect(stripe.named('customer')).toHaveLength(1)
    expect(stripe.named('expire')).toEqual([['expire', 'cs_1']])
    stripe.state.expireError = Object.assign(new Error('Network'), { type: 'StripeConnectionError' })
    expect((await site.post('/account/checkout', { plan: 'starter' }, user)).status).toBe(500)
    expect(stripe.named('session')).toHaveLength(2)
  })

  it.each([
    { unit_amount: 100 },
    { currency: 'eur' },
    { recurring: { interval: 'year', interval_count: 1 } },
    { recurring: { interval: 'month', interval_count: 3 } },
  ])('refuses a price that differs from the page: %o', async (change) => {
    Object.assign(stripe.state.price, change)
    const user = await site.signUp()
    expect((await site.post('/account/checkout', { plan: 'starter' }, user)).status).toBe(500)
    expect(stripe.named('session')).toHaveLength(0)
  })

  it.each(['active', 'trialing', 'past_due', 'unpaid'])('starts no second subscription when one is %s', async (status) => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer, { status })
    const response = await site.post('/account/checkout', { plan: 'starter' }, user)
    expect(response.headers.get('location')).toBe('https://billing.stripe.com/p')
    expect(stripe.named('session')).toHaveLength(1)
    expect(stripe.named('portal')[0]![1]).toMatchObject({ customer: user.customer, configuration: 'bpc_1' })
  })

  it('allows a new one after an incomplete one', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer, { status: 'incomplete' })
    await site.post('/account/checkout', { plan: 'starter' }, user)
    expect(stripe.named('session')).toHaveLength(2)
  })

  it('has no stand-in pages', async () => {
    const user = await buyer()
    for (const path of ['/standin/portal', '/standin/checkout/cs_1']) {
      expect((await site.get(path, user)).status).toBe(404)
      expect((await site.post(path, { answer: 'pay' }, user)).status).toBe(404)
    }
  })
})

describe('webhook', () => {
  it('saves what Stripe says now, for each of the message types', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    const invoice = { customer: user.customer, parent: { subscription_details: { subscription: user.sub } } }
    for (const [type, object] of [
      ['checkout.session.completed', { customer: user.customer, subscription: user.sub }],
      ['customer.subscription.created', about(user)],
      ['invoice.paid', invoice],
      ['invoice.payment_failed', invoice],
    ] as const) {
      await database.pool.query('delete from subscriptions where id = $1', [user.sub])
      expect((await deliver(type, object)).status, type).toBe(200)
      expect(await state(user.id), type).toMatchObject({ state: 'paid', planId: 'starter' })
    }
    expect((await state(user.id)).renewsAt).toEqual(new Date(PERIOD_END * 1000))
    stripe.subscribe(user.sub, user.customer, { cancel_at_period_end: true })
    await deliver('customer.subscription.updated', about(user))
    expect((await state(user.id)).endsAt).toEqual(new Date(PERIOD_END * 1000))
  })

  it('refuses a missing or wrong signature, an old one, a changed body and the wrong mode', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    const old = Math.floor(Date.now() / 1000) - 3600
    for (const options of [{ secret: 'whsec_other' }, { timestamp: old }, { change: true }, { livemode: true }]) {
      const response = await deliver('customer.subscription.created', about(user), options)
      expect(response.status).toBe(400)
      expect(await response.text()).toBe('')
    }
    expect((await site.request('POST', '/webhooks/stripe', { origin: null }, '{}')).status).toBe(400)
    expect((await state(user.id)).state).toBe('none')
  })

  it('limits only bad signatures', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    // A window may turn over in the middle, so send twice the limit
    const statuses = []
    for (let i = 0; i < 122; i++) statuses.push((await deliver('x', {}, { secret: 'wrong' })).status)
    expect(statuses).toContain(429)
    expect((await deliver('customer.subscription.created', about(user))).status).toBe(200)
  })

  it('handles a repeated message once', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    await deliver('customer.subscription.created', about(user), { id: `evt_same_${user.id}` })
    stripe.subscribe(user.sub, user.customer, { status: 'canceled' })
    expect((await deliver('customer.subscription.created', about(user), { id: `evt_same_${user.id}` })).status).toBe(200)
    expect((await state(user.id)).state).toBe('paid')
  })

  it('is not misled by late messages in the wrong order', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer, { status: 'canceled' })
    await deliver('customer.subscription.deleted', about(user))
    await deliver('customer.subscription.created', { ...about(user), status: 'active' })
    expect((await state(user.id)).state).toBe('none')
  })

  it('saves nothing for an unknown customer or another message type', async () => {
    const user = await buyer()
    stripe.subscribe('sub_stranger', 'cus_stranger')
    const stranger = { id: 'sub_stranger', customer: 'cus_stranger' }
    expect((await deliver('customer.subscription.created', stranger, { id: 'evt_stranger' })).status).toBe(200)
    expect((await deliver('charge.refunded', { customer: user.customer }, { id: 'evt_other' })).status).toBe(200)
    const { rowCount } = await database.pool.query("select 1 from payment_events where id in ('evt_stranger', 'evt_other')")
    expect(rowCount).toBe(0)
  })

  it('saves nothing when the subscription is another customer’s', async () => {
    const user = await buyer()
    const other = await buyer()
    stripe.subscribe(user.sub, other.customer)
    await deliver('customer.subscription.created', about(user))
    expect((await state(user.id)).state).toBe('none')
    expect((await state(other.id)).state).toBe('none')
  })

  it('answers 500 after an error, and works when the message comes again', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    stripe.state.broken = true
    const id = `evt_${user.id}`
    expect((await deliver('customer.subscription.created', about(user), { id })).status).toBe(500)
    stripe.state.broken = false
    expect((await deliver('customer.subscription.created', about(user), { id })).status).toBe(200)
    expect((await state(user.id)).state).toBe('paid')
  })

  it('counts only the present mode, and knows no plan for another price', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    await deliver('customer.subscription.created', about(user))
    expect((await planStateFor(database.pool, user.id, 'live')).state).toBe('none')
    const item = { current_period_end: PERIOD_END, price: { id: 'price_x', lookup_key: null, metadata: {} } }
    stripe.subscribe(user.sub, user.customer, { items: { data: [item] } })
    await deliver('customer.subscription.updated', about(user))
    expect((await state(user.id)).state).toBe('none')
  })

  it('does not mark as paid on coming back from checkout', async () => {
    const user = await buyer()
    const page = await (await site.get('/account/plan?from=checkout', user)).text()
    expect(page).toContain('Waiting for confirmation')
    expect((await state(user.id)).state).toBe('none')
  })
})
