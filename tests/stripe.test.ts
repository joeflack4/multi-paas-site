import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { releaseLease, tryLease, waitForLease } from '../src/leases.js'
import { checkoutLease } from '../src/payments/types.js'
import { stripeClient } from '../src/payments/index.js'
import { planStateFor } from '../src/payments/plan.js'
import { createStripePayments, type StripeClient } from '../src/payments/stripe.js'
import { PASSWORD, testApp, testDatabase, webhooks } from './helpers.js'
import { leftovers } from './leftovers.js'

const SECRET = 'whsec_test'
const ENV = { STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET }
const PERIOD_END = 2_000_000_000

/** A Stripe that only remembers what it was asked */
function fakeStripe() {
  const calls: [string, ...unknown[]][] = []
  const subscriptions = new Map<string, Record<string, unknown>>()
  const price = { id: 'price_1', currency: 'usd', unit_amount: 4900, recurring: { interval: 'month', interval_count: 1 } }
  const state = {
    price,
    broken: false,
    expireError: null as null | Error,
    /** How long each call takes */
    /** While set, no call to Stripe gets its answer */
    gate: null as Promise<void> | null,
    /** Runs while a subscription is on its way back */
    retrieving: null as null | (() => Promise<unknown>),
    /** The call that fails: 'expire' has expireError */
    failing: null as null | 'list' | 'cancel',
    /** Runs after a list of subscriptions was taken */
    listed: null as null | (() => void),
  }
  const call = async <T>(name: string, result: T, ...args: unknown[]) => {
    calls.push([name, ...args])
    await state.gate
    return result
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
          await call('expire', null, id)
          if (state.expireError) throw state.expireError
        },
      },
    },
    subscriptions: {
      list: async ({ customer }: { customer: string }) => {
        if (state.failing === 'list') throw new Error('Stripe is down')
        const data = structuredClone([...subscriptions.values()].filter((entry) => entry.customer === customer))
        state.listed?.()
        return call('list', { data }, customer)
      },
      cancel: async (...args: [string]) => {
        if (state.failing === 'cancel') throw new Error('Stripe is down')
        subscriptions.get(args[0])!.status = 'canceled'
        return call('cancel', null, ...args)
      },
      retrieve: async (id: string) => {
        if (state.broken) throw new Error('Stripe is down')
        // As it was when asked, however long the answer takes
        const then = structuredClone(subscriptions.get(id))
        await call('retrieve', null, id)
        await state.retrieving?.()
        return then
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
  return { client, calls, named, state, subscribe, subscriptions }
}

let database: Awaited<ReturnType<typeof testDatabase>>
let stripe: ReturnType<typeof fakeStripe>
let site: ReturnType<typeof testApp>
beforeAll(async () => void (database = await testDatabase()))
beforeEach(async () => {
  await database.pool.query('delete from rate_limits')
  await database.pool.query('delete from leases')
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
      // No fixed idempotency key: Stripe would repeat a saved error for a day
      { email: user.email, metadata: { user_id: user.id } },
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

/** The first fetch waits for the returned function, the later ones don't */
function holdFirstFetch() {
  let started!: () => void
  let finish!: () => void
  const fetching = new Promise<void>((resolve) => (started = resolve))
  const held = new Promise<void>((resolve) => (finish = resolve))
  stripe.state.retrieving = () => {
    stripe.state.retrieving = null
    started()
    return held
  }
  return { fetching, finish }
}

describe('leases', () => {
  it('go to one at a time, and to another once they ran out', async () => {
    const { pool } = database
    const first = await tryLease(pool, 'k', 60)
    expect(first).toBeTruthy()
    expect(await tryLease(pool, 'k', 60)).toBeNull()
    await expect(waitForLease(pool, 'k', 60, 300)).rejects.toThrow()
    await pool.query("update leases set until = now() - interval '1 second' where key = 'k'")
    const second = await tryLease(pool, 'k', 60)
    expect(second).toBeTruthy()
    // The earlier holder can't end the later one's
    await releaseLease(pool, 'k', first!)
    expect(await tryLease(pool, 'k', 60)).toBeNull()
    await releaseLease(pool, 'k', second!)
    expect(await tryLease(pool, 'k', 60)).toBeTruthy()
  })
})

describe('slow calls to Stripe', () => {
  it('keep no connection, so that the site stays quick', async () => {
    const buyers = []
    for (let i = 0; i < 30; i++) {
      const id = randomUUID()
      const customer = `cus_${id}`
      await database.pool.query('insert into "user" (id, name, email, "emailVerified") values ($1, \'\', $2, false)', [
        id,
        `${id}@example.com`,
      ])
      await database.pool.query("insert into payment_customers (user_id, mode, customer_id) values ($1, 'test', $2)", [
        id,
        customer,
      ])
      const buyer = { id, customer, sub: `sub_${id}` }
      stripe.subscribe(buyer.sub, customer)
      buyers.push(buyer)
    }
    const eager = await site.signUp()
    const other = await site.signUp()
    let open!: () => void
    stripe.state.gate = new Promise((resolve) => (open = resolve))

    const checkouts = Array.from({ length: 19 }, () => site.post('/account/checkout', { plan: 'starter' }, eager))
    const messages = buyers.map((buyer) => deliver('customer.subscription.created', about(buyer)))
    // All 31 wait for Stripe now: more than there are connections
    await vi.waitFor(async () => {
      const { rows } = await database.pool.query('select count(*)::int as count from leases')
      expect(rows[0].count).toBe(31)
    }, 8000)
    for (const path of ['/api/health', '/account']) expect((await site.get(path, other)).status, path).toBe(200)
    open()
    const answers = await Promise.all(checkouts)
    expect(answers.filter((response) => response.status === 303)).toHaveLength(1)
    const refused = answers.filter((response) => response.status === 409)
    expect(refused).toHaveLength(18)
    expect(await refused[0]!.text()).toContain('Your payment page is already opening')
    expect(stripe.named('customer')).toHaveLength(1)
    expect((await Promise.all(messages)).map((response) => response.status)).toEqual(Array(30).fill(200))
    for (const buyer of buyers) expect((await state(buyer.id)).state).toBe('paid')
    // Given back: the next one gets through
    expect((await database.pool.query('select key from leases')).rows).toEqual([])
  })

  it('never save an older state over a newer one', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    const slow = holdFirstFetch()
    const older = deliver('customer.subscription.updated', about(user))
    await slow.fetching
    stripe.subscribe(user.sub, user.customer, { status: 'canceled' })
    const newer = deliver('customer.subscription.deleted', about(user))
    await sleep(300)
    slow.finish()
    expect([(await older).status, (await newer).status]).toEqual([200, 200])
    expect((await state(user.id)).state).toBe('none')
  })

  it('handle a message once when it comes twice at the same time', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    const slow = holdFirstFetch()
    const id = `evt_twice_${user.id}`
    const first = deliver('customer.subscription.created', about(user), { id })
    await slow.fetching
    const second = deliver('customer.subscription.created', about(user), { id })
    await sleep(300)
    slow.finish()
    expect([(await first).status, (await second).status]).toEqual([200, 200])
    expect(stripe.named('retrieve')).toHaveLength(1)
  })

  it('save nothing once the lease is no longer ours', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    // As if ours ran out, and another message took over and finished
    stripe.state.retrieving = () => database.pool.query('delete from leases')
    const id = `evt_lost_${user.id}`
    expect((await deliver('customer.subscription.created', about(user), { id })).status).toBe(500)
    expect((await state(user.id)).state).toBe('none')
    expect((await database.pool.query('select 1 from payment_events where id = $1', [id])).rowCount).toBe(0)
  })

  it('time out after 8 seconds, with one more try', () => {
    const client = stripeClient('sk_test_not_a_key') as any
    expect(client.getApiField('timeout')).toBe(8000)
    expect(client.getMaxNetworkRetries()).toBe(1)
  })
})

describe('a first payment that did not finish', () => {
  it('leaves the plan buttons, so that it can be tried again', async () => {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer, { status: 'incomplete' })
    await deliver('customer.subscription.created', about(user))
    const page = await (await site.get('/account/plan', user)).text()
    expect(page).toContain('Waiting for confirmation')
    expect(page).toContain('action="/account/checkout"')
  })
})

describe('deleting an account with Stripe', () => {
  const remove = (user: { cookie: string }, password = PASSWORD) => site.post('/account/delete', { password }, user)
  const statusOf = (id: string) => stripe.subscriptions.get(id)!.status

  /** Every row that is about this account */
  const rowsOf = async (user: { id: string; email: string; customer: string }) => {
    const rows = []
    for (const [sql, value] of [
      ['select * from "user" where id = $1', user.id],
      ['select * from session where "userId" = $1', user.id],
      ['select * from payment_customers where user_id = $1', user.id],
      ['select * from subscriptions where customer_id = $1', user.customer],
      ['select * from invites where email = $1', user.email],
    ]) rows.push((await database.pool.query(sql!, [value])).rows)
    return rows
  }

  async function payer() {
    const user = await buyer()
    stripe.subscribe(user.sub, user.customer)
    await deliver('customer.subscription.created', about(user))
    return user
  }

  it('closes the page, cancels every plan that runs, and keeps the Stripe customer', async () => {
    const user = await payer()
    for (const status of ['past_due', 'incomplete', 'canceled', 'incomplete_expired']) {
      stripe.subscribe(`${status}_${user.id}`, user.customer, { status })
    }
    const other = await payer()
    const before = await rowsOf(other)
    expect((await remove(user)).status).toBe(200)
    expect(stripe.named('expire')).toEqual([['expire', expect.any(String)]])
    // Only the id: no refund and no other option
    expect(stripe.named('cancel').sort()).toEqual(
      [user.sub, `incomplete_${user.id}`, `past_due_${user.id}`].map((id) => ['cancel', id]).sort(),
    )
    expect(await rowsOf(user)).toEqual([[], [], [], [], []])
    expect(await rowsOf(other)).toEqual(before)
    expect(statusOf(other.sub)).toBe('active')
    expect(await leftovers(database.pool, user.id, user.email, user.customer)).toEqual([])
  })

  it('goes on when the page is closed already', async () => {
    const user = await buyer()
    stripe.state.expireError = Object.assign(new Error('Already complete'), { type: 'StripeInvalidRequestError' })
    expect((await remove(user)).status).toBe(200)
  })

  it('cancels a page that was paid at the last moment', async () => {
    const user = await buyer()
    stripe.state.listed = () => {
      stripe.state.listed = null
      stripe.subscribe(user.sub, user.customer)
    }
    expect((await remove(user)).status).toBe(200)
    expect(statusOf(user.sub)).toBe('canceled')
  })

  it.each(['expire', 'list', 'cancel'] as const)('deletes nothing when Stripe fails at %s', async (failing) => {
    const user = await payer()
    if (failing === 'expire') stripe.state.expireError = Object.assign(new Error('Network'), { type: 'StripeConnectionError' })
    else stripe.state.failing = failing
    const before = await rowsOf(user)
    const response = await remove(user)
    expect(response.status).toBe(502)
    expect(await response.text()).toContain('nothing was deleted')
    expect(await rowsOf(user)).toEqual(before)
    expect((await site.get('/account', user)).status).toBe(200)
    expect((await database.pool.query('select key from leases')).rows).toEqual([])
    expect(site.logs.join()).not.toContain(user.email)
  })

  it('takes a late message about the deleted account, and saves nothing', async () => {
    const user = await payer()
    await remove(user)
    const id = `evt_late_${user.id}`
    expect((await deliver('customer.subscription.deleted', about(user), { id })).status).toBe(200)
    expect((await database.pool.query('select 1 from payment_events where id = $1', [id])).rowCount).toBe(0)
    expect(await leftovers(database.pool, user.id, user.customer)).toEqual([])
  })

  it('waits for a payment page that is opening, and lets none open meanwhile', async () => {
    const user = await buyer()
    let open!: () => void
    stripe.state.gate = new Promise((resolve) => (open = resolve))
    const deleting = remove(user)
    await vi.waitFor(() => expect(stripe.named('expire')).toHaveLength(1), 8000)
    const checkout = await site.post('/account/checkout', { plan: 'starter' }, user)
    expect(checkout.status).toBe(409)
    expect((await remove(user)).status).toBe(409)
    open()
    expect((await deleting).status).toBe(200)

    const other = await buyer()
    await tryLease(database.pool, checkoutLease('test', other.id), 60)
    expect((await remove(other)).status).toBe(409)
    expect((await rowsOf(other))[0]).toHaveLength(1)
  })

  it('deletes nothing once the lease is no longer ours', async () => {
    const user = await buyer()
    stripe.state.listed = () => void database.pool.query('delete from leases')
    expect((await remove(user)).status).toBe(500)
    expect((await rowsOf(user))[0]).toHaveLength(1)
  })

  it.each(['standin', 'live'])('handles a customer in %s mode, which it can’t end', async (mode) => {
    const user = await payer()
    await database.pool.query('insert into payment_customers (user_id, mode, customer_id) values ($1, $2, $3)', [
      user.id,
      mode,
      `cus_${mode}_${user.id}`,
    ])
    const response = await remove(user)
    expect(response.status).toBe(mode === 'live' ? 502 : 200)
    expect(site.logs).toContain(JSON.stringify({ warning: 'customer in another mode', mode }))
    expect(statusOf(user.sub)).toBe(mode === 'live' ? 'active' : 'canceled')
    expect((await rowsOf(user))[0]).toHaveLength(mode === 'live' ? 1 : 0)
  })
})
