import { generateKeyPairSync, createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'
import { SitePayment, SiteRequest } from '../src/control/contract.js'
import { signPass } from '../src/control/sign.js'
import { createStripePayments } from '../src/payments/stripe.js'
import { checkPass, fakeControl, publicKey } from './fake-control.js'
import { nodeForm, PASSWORD, testApp, testDatabase } from './helpers.js'
import { leftovers } from './leftovers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let control: Awaited<ReturnType<typeof fakeControl>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
})
afterAll(() => database.pool.end())
beforeEach(async () => {
  await database.pool.query('delete from "user"')
  await database.pool.query('delete from control_outbox')
  await database.pool.query('delete from clean_ups')
  await database.pool.query('delete from rate_limits')
  control = await fakeControl()
  site = testApp(database, control.env)
})
afterEach(async () => {
  await site.link.stop()
  await control.stop()
})

const query = async <T = any>(sql: string, values: unknown[] = []) =>
  (await database.pool.query(sql, values)).rows as T[]
const outbox = (userId: string) =>
  query<{ kind: string; body: any; tries: number; sent: boolean; refused: string | null }>(
    'select kind, body, tries, sent_at is not null as sent, refused from control_outbox where user_id = $1 order by id',
    [userId],
  )
/** As if the waiting times had passed */
const later = () => database.pool.query('update control_outbox set next_try_at = now()')
const aMinuteLater = () =>
  database.pool.query("update node_requests set control_asked_at = control_asked_at - interval '1 minute'")
/** Control is back: the site's memory of it being down is gone */
const restart = () => (site = testApp(database, control.env))
const posted = () => control.calls.filter((call) => call.method === 'POST')
const asked = () => control.calls.filter((call) => call.method === 'GET')
const what = () => posted().map((call) => call.body.kind ?? `payment ${call.body.payment.status}`)

type User = Awaited<ReturnType<ReturnType<typeof testApp>['signUp']>>
async function ask(user: User, fields: Record<string, string> = {}) {
  const response = await site.post('/nodes', nodeForm(fields), user)
  expect(response.status).toBe(303)
  return response.headers.get('location')!.split('/').at(-1)!
}
async function pay(user: User) {
  const checkout = await site.post('/account/checkout', { plan: 'starter' }, user)
  const response = await site.post(checkout.headers.get('location')!, { answer: 'pay' }, user)
  expect(response.status).toBe(303)
}

describe('the pass', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/site-passes.json', import.meta.url), 'utf8'))

  it("judges all of the contract's cases right", () => {
    const keys = { k1: publicKey(fixture.keys.k1) }
    expect(fixture.cases).toHaveLength(37)
    for (const one of fixture.cases) {
      expect(Boolean(checkPass(one, keys, fixture.now)), one.name).toBe(one.accept)
    }
  })

  it('that we sign is accepted, lasts 55 seconds and has its own jti', () => {
    const { privateKey } = generateKeyPairSync('ed25519')
    const keys = { k9: createPublicKey(privateKey) }
    const request = { method: 'POST', path: '/intake/v1/site/requests?x=1', body: '{"note":"café"}', use: 'request' } as const
    const sign = () => checkPass({ ...request, token: signPass({ key: privateKey, keyId: 'k9' }, request, 1000) }, keys, 1000)
    const [first, second] = [sign()!, sign()!]
    expect(first.exp - first.iat).toBe(55)
    expect(first.jti).not.toBe(second.jti)
  })
})

describe('settings', () => {
  const base = { DATABASE_URL: 'postgres://localhost/x' }
  const key = () => generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  const all = { CONTROL_URL: 'https://control.example', CONTROL_SIGNING_KEY: key(), CONTROL_KEY_ID: 'k1' }

  it('take all three or none', () => {
    expect(loadConfig(base).control).toBeNull()
    expect(loadConfig({ ...base, ...all }).control).toMatchObject({ url: 'https://control.example', keyId: 'k1' })
    for (const name of Object.keys(all)) {
      expect(() => loadConfig({ ...base, ...all, [name]: '' })).toThrow('all of CONTROL_URL')
    }
  })

  it.each(['http://control.example', 'https://control.example/path', 'https://a:b@control.example', 'ftp://localhost', 'no'])(
    'refuse the address %s',
    (url) => expect(() => loadConfig({ ...base, ...all, CONTROL_URL: url })).toThrow('CONTROL_URL'),
  )

  it('refuse what is no Ed25519 key, without repeating it', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'der', type: 'pkcs8' })
    for (const bad of ['SECRETSECRET', rsa.toString('base64'), `${key()}!SECRET`]) {
      try {
        loadConfig({ ...base, ...all, CONTROL_SIGNING_KEY: bad })
        expect.unreachable()
      } catch (error) {
        expect((error as Error).message).toContain('CONTROL_SIGNING_KEY')
        expect((error as Error).message).not.toContain(bad.slice(0, 12))
      }
    }
  })
})

describe('what Control is told', () => {
  it('is the account, the request and the payment, each in the shape of the contract, then emptied', async () => {
    const user = await site.signUp()
    const id = await ask(user, { sensitive_data: 'health', name: 'n'.repeat(60) })
    await pay(user)
    expect(what()).toEqual(['new_customer', 'new_node', 'payment paid'])
    const [account, node, payment] = posted().map((call) => call.body)
    expect(SiteRequest.parse(account)).toMatchObject({
      customer_id: user.id, contact_email: user.email, contact_email_verified: true, node: null, payment: null,
      plan: null, company: null, contact_name: null, terms_version: null,
    })
    expect(SiteRequest.parse(node)).toMatchObject({
      request_id: id.replaceAll('-', ''),
      node: { region: 'us', sensitive_data: 'health', expected_use: 'small', name: 'n'.repeat(60) },
    })
    expect(node.request_id[12]).toBe('4')
    expect(SitePayment.parse(payment).payment).toMatchObject({ provider: 'standin', mode: 'standin', ends_at: null })
    expect(payment.payment.subscription_ref).toMatch(/^sub_/)
    for (const row of await outbox(user.id)) expect(row).toMatchObject({ sent: true, body: {} })
  })

  it('says when a plan is cancelled, kept or failing, and only when something changed', async () => {
    const user = await site.signUp()
    await pay(user)
    for (const answer of ['cancel', 'cancel', 'resume', 'fail', 'fail']) {
      await site.post('/standin/portal', { answer }, user)
    }
    expect(what()).toEqual(['new_customer', 'payment paid', 'payment paid', 'payment paid', 'payment failed'])
    expect(posted().slice(1).every((call) => call.body.plan === 'starter')).toBe(true)
    const ends = posted().slice(1).map((call) => Boolean(call.body.payment.ends_at))
    expect(ends).toEqual([false, true, false, false])
    await ask(user)
    expect(posted().at(-1)!.body).toMatchObject({ plan: 'starter', payment: { status: 'failed' } })
  })

  it("comes from Stripe's webhook too, with a trial as trial", async () => {
    let status = 'trialing'
    let customer = ''
    const env = { ...control.env, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'w' }
    const stripe = testApp(database, env, (pool) =>
      createStripePayments({
        client: {
          webhooks: { constructEvent: (body: string | Buffer) => JSON.parse(body.toString()) },
          subscriptions: {
            retrieve: async () => ({ id: 'sub_1', customer, status, items: { data: [] }, cancel_at: null }),
          },
        } as never,
        pool, mode: 'test', webhookSecret: 'w', appUrl: 'http://localhost:3300',
      }),
    )
    const user = await stripe.signUp()
    customer = `cus_${user.id}`
    await query("insert into payment_customers (user_id, mode, customer_id) values ($1, 'test', $2)", [user.id, customer])
    const event = (id: string) =>
      stripe.request('POST', '/webhooks/stripe', { origin: null }, JSON.stringify({
        id, type: 'customer.subscription.updated', livemode: false, data: { object: { id: 'sub_1', customer } },
      }))
    expect((await event(`evt_1_${user.id}`)).status).toBe(200)
    // No plan of ours has this price, so it counts as nothing
    expect(posted().at(-1)!.body.payment).toMatchObject({ provider: 'stripe', mode: 'test', status: 'none' })
    status = 'past_due'
    await event(`evt_2_${user.id}`)
    expect(what()).toEqual(['new_customer', 'payment none', 'payment failed'])
    await stripe.link.stop()
  })

  it('waits while Control is down, without getting in the way, then arrives once and in order', async () => {
    control.behaviour.down = true
    const user = await site.signUp()
    await ask(user)
    await pay(user)
    expect((await site.get('/account', user)).status).toBe(200)
    expect(posted()).toHaveLength(0)
    const rows = await outbox(user.id)
    expect(rows.map((row) => row.sent)).toEqual([false, false, false])
    // Only the first of an account's rows is tried
    expect(rows.map((row) => row.tries)).toEqual([1, 0, 0])

    control.behaviour.down = false
    await site.link.send()
    expect(posted()).toHaveLength(0)
    await later()
    await site.link.send()
    await site.link.send()
    expect(what()).toEqual(['new_customer', 'new_node', 'payment paid'])
  })

  it('waits longer after each failure: 1, 5, 15, then 60 minutes', async () => {
    control.behaviour.down = true
    const user = await site.signUp()
    for (const minutes of [5, 15, 60, 60]) {
      await later()
      await site.link.send()
      const [row] = await query("select extract(epoch from next_try_at - now()) / 60 as minutes from control_outbox where user_id = $1", [user.id])
      expect(Math.round(Number(row.minutes))).toBe(minutes)
    }
  })

  it.each([
    [500, 'broken'], [503, 'busy'], [408, 'slow'], [429, 'too_many'], [401, 'wrong_pass'], [404, 'not_found'],
  ])('is sent again after %i', async (status, code) => {
    control.behaviour.fail = { status, code }
    const user = await site.signUp()
    expect(await outbox(user.id)).toMatchObject([{ sent: false, refused: null, tries: 1 }])
    control.behaviour.fail = null
    await later()
    await site.link.send()
    expect(await outbox(user.id)).toMatchObject([{ sent: true, body: {} }])
  })

  it("doesn't make two after an answer was lost", async () => {
    const user = await site.signUp()
    control.behaviour.lose = true
    await ask(user)
    control.behaviour.lose = false
    await later()
    await site.link.send()
    expect(what()).toEqual(['new_customer', 'new_node', 'new_node'])
    expect(control.requests.size).toBe(2)
    expect((await outbox(user.id)).every((row) => row.sent && !row.refused)).toBe(true)
  })

  it('is sent once when two servers send at the same time', async () => {
    control.behaviour.down = true
    const users = [await site.signUp(), await site.signUp(), await site.signUp()]
    for (const user of users) await ask(user)
    control.behaviour.down = false
    control.behaviour.delay = 20
    await later()
    const other = testApp(database, control.env)
    restart()
    await Promise.all([site.link.send(), other.link.send()])
    await site.link.send()
    expect(posted()).toHaveLength(6)
    for (const user of users) {
      const mine = posted().filter((call) => call.body.customer_id === user.id)
      expect(mine.map((call) => call.body.kind)).toEqual(['new_customer', 'new_node'])
    }
    await other.link.stop()
  })

  it("isn't held up by a refused row, and the log has only its kind, status and code", async () => {
    control.behaviour.fail = { status: 422, code: 'invalid', when: (body) => body.kind === 'new_customer' }
    const user = await site.signUp()
    await ask(user, { name: 'Secret name here' })
    expect(await outbox(user.id)).toMatchObject([{ refused: 'invalid', sent: false }, { sent: true }])
    expect(site.logs.join()).toContain('{"control":"refused","kind":"request","status":422,"code":"invalid"}')
  })

  it("goes on when Control doesn't know the customer of a payment, and tells it all with the next request", async () => {
    control.behaviour.fail = { status: 422, code: 'invalid', when: (body) => body.kind === 'new_customer' }
    const user = await site.signUp()
    await pay(user)
    expect(await outbox(user.id)).toMatchObject([{ refused: 'invalid' }, { kind: 'payment', refused: 'not_found' }])
    await ask(user)
    expect(posted().at(-1)!.body).toMatchObject({ kind: 'new_node', plan: 'starter', payment: { status: 'paid' } })
  })

  it('leaves nothing personal and no key in the logs', async () => {
    const user = await site.signUp()
    control.behaviour.fail = { status: 500, code: 'SECRET CODE' }
    await ask(user, { name: 'Secret name here' })
    control.behaviour.fail = { status: 409, code: 'different' }
    await later()
    restart()
    await site.link.send()
    control.behaviour.fail = null
    control.behaviour.down = true
    await pay(user)
    const logs = site.logs.join('\n')
    for (const secret of [user.email, 'Secret', 'SECRET', control.privateKey.slice(20), 'Bearer', 'eyJ']) {
      expect(logs).not.toContain(secret)
    }
  })

  it('is kept while Control is not set up, and sent once it is', async () => {
    const without = testApp(database)
    const user = await without.signUp()
    await without.post('/nodes', nodeForm(), user)
    expect(control.tries()).toBe(0)
    expect(await outbox(user.id)).toHaveLength(2)
    await site.link.send()
    expect(what()).toEqual(['new_customer', 'new_node'])
  })

  it('includes an account that was missed at sign-up, once', async () => {
    const user = await site.signUp()
    await query('delete from control_outbox')
    await Promise.all([site.get('/account', user), site.get('/account', user), site.post('/nodes', nodeForm(), user)])
    await site.link.send()
    const rows = await query('select new_customer from control_outbox where user_id = $1 order by id', [user.id])
    expect(rows.map((row) => row.new_customer)).toEqual([true, false])
  })

  it('is sent by a page view, at most once every 15 seconds', async () => {
    control.behaviour.fail = { status: 500, code: 'broken' }
    const user = await site.signUp()
    control.behaviour.fail = null
    await later()
    restart()
    await site.get('/guide', user)
    expect(posted()).toHaveLength(1)
    await query("update control_outbox set sent_at = null, body = '{}'")
    await later()
    const tries = control.tries()
    await site.get('/guide', user)
    expect(control.tries()).toBe(tries)
  })

  it('never makes a visitor wait more than 2 seconds, and after that not at all', async () => {
    control.behaviour.delay = 3500
    let start = Date.now()
    const user = await site.signUp()
    expect(Date.now() - start).toBeGreaterThan(1900)
    expect(Date.now() - start).toBeLessThan(3200)
    start = Date.now()
    await ask(user)
    await site.get('/account', user)
    expect(Date.now() - start).toBeLessThan(1000)
  })
})

describe('the state from Control', () => {
  it('shows what Control says, on the list and on its page', async () => {
    const user = await site.signUp()
    const id = await ask(user)
    control.set(id, { state: 'needs_customer', message: 'Which shop system do you use?' })
    const page = await (await site.get(`/nodes/${id}`, user)).text()
    expect(page).toContain('We need something from you')
    expect(page).toContain('Which shop system do you use?')

    control.set(id, { state: 'ready', message: '', node_url: 'https://node.example/start' })
    await aMinuteLater()
    const ready = await (await site.get(`/nodes/${id}`, user)).text()
    expect(ready).toContain('href="https://node.example/start"')
    expect(ready).toContain('The keys come separately, from a person.')
    expect(ready).not.toContain('Note from us')

    // Final: it isn't asked about again
    await aMinuteLater()
    const before = asked().length
    await site.get('/account', user)
    expect(asked()).toHaveLength(before)
  })

  it('shows a cancelled request as cancelled', async () => {
    const user = await site.signUp()
    const id = await ask(user)
    control.set(id, { state: 'cancelled' })
    expect(await (await site.get('/account', user)).text()).toContain('Cancelled')
  })

  it.each(['http://node.example', 'javascript:alert(1)', 'data:text/html,x'])('makes no link of %s', async (url) => {
    const user = await site.signUp()
    const id = await ask(user)
    control.set(id, { state: 'ready', node_url: url })
    const page = await (await site.get(`/nodes/${id}`, user)).text()
    // The contract allows only https, so such an answer isn't used at all
    expect(page).toContain('Received')
    expect(page).not.toContain(url)
  })

  it('is asked at most once a minute for each request, also by many visits at once', async () => {
    const user = await site.signUp()
    const id = await ask(user)
    await ask(user)
    await Promise.all([1, 2, 3].flatMap(() => [site.get('/account', user), site.get(`/nodes/${id}`, user)]))
    await site.get('/account', user)
    expect(asked()).toHaveLength(2)
    await aMinuteLater()
    await site.get(`/nodes/${id}`, user)
    expect(asked()).toHaveLength(3)
  })

  it('never crosses between customers', async () => {
    const [one, two] = [await site.signUp(), await site.signUp()]
    const [first, second] = [await ask(one), await ask(two)]
    control.set(first, { state: 'declined', message: 'Only for the first' })
    expect((await site.get(`/nodes/${first}`, two)).status).toBe(404)
    expect(asked()).toHaveLength(0)
    await site.get('/account', one)
    expect(asked().map((call) => call.path)).toEqual([`/intake/v1/site/requests/${first.replaceAll('-', '')}`])
    const rows = await query('select id, status, note from node_requests order by created_at')
    expect(rows).toEqual([
      { id: first, status: 'declined', note: 'Only for the first' },
      { id: second, status: 'received', note: null },
    ])
  })

  it('that does not fit the request is not saved', async () => {
    const user = await site.signUp()
    const id = await ask(user)
    const other = await ask(user)
    control.set(other, { state: 'declined' })
    // An answer about another request
    const stored = control.requests.get(id.replaceAll('-', ''))!
    Object.assign(stored.state, { request_id: other.replaceAll('-', ''), state: 'ready' })
    await site.get(`/nodes/${id}`, user)
    const [row] = await query('select status from node_requests where id = $1', [id])
    expect(row.status).toBe('received')
  })

  it('leaves what is saved when Control is down, and before the request was sent', async () => {
    control.behaviour.down = true
    const user = await site.signUp()
    const id = await ask(user)
    restart()
    control.behaviour.down = false
    const tries = control.tries()
    expect(await (await site.get(`/nodes/${id}`, user)).text()).toContain('Received')
    expect(asked()).toHaveLength(0)
    expect(control.tries()).toBe(tries)
  })
})

describe('deleting', () => {
  const remove = async (user: User, on = site) => {
    expect((await on.post('/account/delete', { password: PASSWORD }, user)).status).toBe(200)
  }
  const deletes = () => posted().filter((call) => call.path === '/intake/v1/site/delete')
  const state = (id: string) => {
    const path = `/intake/v1/site/requests/${id.replaceAll('-', '')}`
    const token = signPass(site.config.control!, { method: 'GET', path, body: '', use: 'state' })
    return fetch(control.url + path, { headers: { authorization: `Bearer ${token}` } })
  }
  const cleanUp = async () => {
    await query('delete from clean_ups')
    expect((await site.get('/api/clean-up')).status).toBe(200)
  }
  const makeOld = async (user: User) => {
    await query("update node_requests set updated_at = now() - interval '3 years' where user_id = $1", [user.id])
    await query("update last_contact set at = now() - interval '3 years' where user_id = $1", [user.id])
  }

  it('an account: Control is told, with ids and a time only, and nothing of the person is left', async () => {
    const [user, other] = [await site.signUp(), await site.signUp()]
    const id = await ask(user)
    await ask(other)
    await pay(user)
    const kept = await outbox(other.id)
    await remove(user)

    const rows = await outbox(user.id)
    expect(rows).toMatchObject([{ kind: 'delete', sent: false }])
    expect(Object.keys(rows[0]!.body).sort()).toEqual(['at', 'customer_id', 'delete_id', 'request_id'])
    expect(await leftovers(database.pool, user.id, user.email)).toEqual([])
    expect(await outbox(other.id)).toEqual(kept)

    await site.link.send()
    expect(deletes()).toHaveLength(0)
    await later()
    await site.link.send()
    await site.link.send()
    expect(deletes().map((call) => call.body)).toMatchObject([{ customer_id: user.id, request_id: null }])
    expect(await outbox(user.id)).toMatchObject([{ sent: true, body: {} }])
    expect([...control.requests.values()].map((request) => request.body.customer_id)).toEqual([other.id, other.id])
    expect(control.payments.size).toBe(0)
    expect((await state(id)).status).toBe(404)

    await query("update control_outbox set sent_at = now() - interval '31 days' where user_id = $1", [user.id])
    await cleanUp()
    expect(await outbox(user.id)).toEqual([])
  })

  it('waits while Control is down, however long, also past a refusal', async () => {
    const user = await site.signUp()
    control.behaviour.down = true
    await ask(user)
    await remove(user)
    await later()
    await site.link.send()
    expect(await outbox(user.id)).toMatchObject([{ kind: 'delete', sent: false, tries: 1 }])
    await query("update control_outbox set created_at = now() - interval '1 year'")
    await cleanUp()
    control.behaviour.down = false
    control.behaviour.fail = { status: 422, code: 'invalid' }
    await later()
    await site.link.send()
    expect(await outbox(user.id)).toMatchObject([{ sent: false, refused: null, tries: 2 }])
    control.behaviour.fail = null
    await later()
    await site.link.send()
    expect(deletes()).toHaveLength(1)
  })

  it('is kept while Control is not set up, and sent once it is', async () => {
    const without = testApp(database)
    const user = await without.signUp()
    await without.post('/nodes', nodeForm(), user)
    await remove(user, without)
    expect(await outbox(user.id)).toMatchObject([{ kind: 'delete' }])
    expect(control.tries()).toBe(0)
    await later()
    await site.link.send()
    expect(posted().map((call) => call.path)).toEqual(['/intake/v1/site/delete'])
  })

  it("isn't taken for done after an answer was lost, and the repeat does no harm", async () => {
    const user = await site.signUp()
    await remove(user)
    control.behaviour.lose = true
    await later()
    await site.link.send()
    control.behaviour.lose = false
    expect(await outbox(user.id)).toMatchObject([{ sent: false, tries: 1 }])
    await later()
    await site.link.send()
    expect(deletes()).toHaveLength(2)
    expect(deletes()[0]!.body).toEqual(deletes()[1]!.body)
    expect(await outbox(user.id)).toMatchObject([{ sent: true, body: {} }])
  })

  it('arrives after a message that was on its way, which leaves nothing behind', async () => {
    control.behaviour.down = true
    const user = await site.signUp()
    control.behaviour.down = false
    control.behaviour.delay = 300
    await later()
    const tries = control.tries()
    const sending = site.link.send()
    while (control.tries() === tries) await new Promise((resolve) => setTimeout(resolve, 10))
    await remove(user)
    const [row] = await query('select extract(epoch from next_try_at - now()) as seconds from control_outbox')
    expect(Number(row.seconds)).toBeGreaterThan(25)
    await sending
    expect(what()).toEqual(['new_customer'])
    expect(await outbox(user.id)).toMatchObject([{ kind: 'delete', sent: false, tries: 0 }])
    await later()
    await site.link.send()
    expect(posted().at(-1)!.path).toBe('/intake/v1/site/delete')
    expect(control.requests.size).toBe(0)
  })

  it("isn't held back by a message that Control's limits keep turning away, which never goes", async () => {
    control.behaviour.fail = { status: 429, code: 'too_many', when: (body) => Boolean(body.kind) }
    const user = await site.signUp()
    await ask(user)
    await remove(user)
    await query("update control_outbox set next_try_at = now() where kind = 'delete'")
    await site.link.send()
    expect(deletes()).toHaveLength(1)
    control.behaviour.fail = null
    await later()
    await site.link.send()
    expect(posted()).toHaveLength(1)
  })

  it('old requests: one message each, once, and never the request after it', async () => {
    const [user, other] = [await site.signUp(), await site.signUp()]
    const sent = await ask(user)
    control.behaviour.fail = { status: 429, code: 'too_many', when: (body) => Boolean(body.kind) }
    const stuck = await ask(user)
    const young = await ask(other)
    await makeOld(user)
    await cleanUp()
    await cleanUp()
    control.behaviour.fail = null
    const rows = await outbox(user.id)
    expect(rows.map((row) => row.kind)).toEqual(['request', 'delete', 'delete'])
    // Its own wait, and no more
    await query("update control_outbox set next_try_at = now() where kind = 'delete'")
    await site.link.send()
    await later()
    await site.link.send()
    const ids = [sent, stuck].map((id) => id.replaceAll('-', '')).sort()
    expect(deletes().map((call) => call.body.request_id).sort()).toEqual(ids)
    expect(deletes().every((call) => call.body.customer_id === user.id)).toBe(true)
    expect(posted().filter((call) => call.body.request_id === stuck.replaceAll('-', '') && call.body.kind)).toHaveLength(0)
    expect((await state(sent)).status).toBe(404)
    expect((await state(young)).status).toBe(200)
    // Its id can't come again as something new
    expect([...control.requests.keys()]).not.toContain(sent.replaceAll('-', ''))
    expect((await outbox(user.id)).every((row) => row.sent)).toBe(true)
  })

  it('a request that is asked about while it goes does no harm', async () => {
    const user = await site.signUp()
    const id = await ask(user)
    control.behaviour.delay = 300
    const tries = control.tries()
    const asking = site.link.ask(user.id)
    while (control.tries() === tries) await new Promise((resolve) => setTimeout(resolve, 10))
    await makeOld(user)
    await query('delete from clean_ups')
    await site.get('/api/clean-up')
    await asking
    expect(await query('select id from node_requests')).toEqual([])
    expect((await site.get(`/nodes/${id}`, user)).status).toBe(404)
  })
})
