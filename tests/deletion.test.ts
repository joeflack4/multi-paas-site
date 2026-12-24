import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInvite } from '../src/invites.js'
import { cookieOf, nodeForm, PASSWORD, testApp, testDatabase } from './helpers.js'
import { leftovers } from './leftovers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
  site = testApp(database)
})
afterAll(() => database.pool.end())
beforeEach(() => database.pool.query('delete from rate_limits'))

type User = Awaited<ReturnType<typeof site.signUp>>
const query = async (sql: string, values: unknown[] = []) => (await database.pool.query(sql, values)).rows
const remove = (user: User, password = PASSWORD) => site.post('/account/delete', { password }, user)
const page = async (user: User) => (await (await site.get('/account/delete', user)).text()).replaceAll('&#39;', "'")
const exists = async (user: User) => (await query('select 1 from "user" where id = $1', [user.id])).length === 1

/** Someone with a plan, a request, a second sign-in and another invitation */
async function customer() {
  const user = await site.signUp()
  const checkout = await site.post('/account/checkout', { plan: 'starter' }, user)
  await site.post(checkout.headers.get('location')!, { answer: 'pay' }, user)
  await site.post('/nodes', nodeForm(), user)
  const second = cookieOf(await site.post('/sign-in', { email: user.email, password: PASSWORD }))
  await createInvite(database.pool, user.email)
  return { ...user, second }
}

describe('the page that asks', () => {
  it('is linked from the account, and says what goes', async () => {
    const user = await site.signUp()
    expect(await (await site.get('/account', user)).text()).toContain('href="/account/delete"')
    const text = await page(user)
    for (const part of ['email address', 'password', 'sign-ins', 'node requests', 'be undone']) expect(text).toContain(part)
    expect(text).toContain('autocomplete="current-password"')
    expect(text).toContain('Delete my account')
    expect(text).toContain('href="/account"')
    expect(text).not.toContain('Your plan ends now')
    expect(text).not.toContain('switch off')
  })

  it('speaks of a plan that there is', async () => {
    expect(await page(await customer())).toContain('Your plan ends now. We don’t refund automatically.')
  })

  it.each([
    ['received', false],
    ['setting_up', true],
    ['ready', true],
    ['cancelled', false],
  ])('speaks of the node of a request that is %s: %s', async (status, said) => {
    const user = await site.signUp()
    await site.post('/nodes', nodeForm(), user)
    await query('update node_requests set status = $2 where user_id = $1', [user.id, status])
    expect((await page(user)).includes('switch off a node')).toBe(said)
  })

  it('needs a signed-in person', async () => {
    expect((await site.get('/account/delete')).headers.get('location')).toBe('/sign-in')
    expect((await site.post('/account/delete', { password: PASSWORD })).headers.get('location')).toBe('/sign-in')
  })
})

describe('deleting an account', () => {
  it('leaves nothing about the person, and nothing else is touched', async () => {
    const user = await customer()
    const other = await customer()
    const dump = async () => [
      await query('select * from "user" where id = $1', [other.id]),
      await query('select * from node_requests where user_id = $1', [other.id]),
      await query('select * from session where "userId" = $1 order by id', [other.id]),
      await query('select * from control_outbox where user_id = $1 order by id', [other.id]),
      await query('select * from payment_customers where user_id = $1', [other.id]),
      await query('select * from invites where email = $1 order by token_hash', [other.email]),
      await query('select * from last_contact where user_id = $1', [other.id]),
    ]
    const before = await dump()
    const [mine] = await query('select customer_id from payment_customers where user_id = $1', [user.id])
    const needles = [user.id, user.email, mine.customer_id as string]
    expect(await leftovers(database.pool, ...needles)).toContain('control_outbox.body')

    const response = await remove(user)
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.getSetCookie().join()).toContain('Max-Age=0')
    const text = await response.text()
    expect(text).toContain('Your account is deleted')
    expect(text).toContain('href="/sign-in"')
    expect(text).not.toContain('action="/sign-out"')

    // No exceptions among text and json columns. Limits and known sign-ins hold keyed hashes only
    expect(await leftovers(database.pool, ...needles)).toEqual([])
    expect(await dump()).toEqual(before)
    for (const cookie of [user.cookie, user.second]) {
      expect((await site.get('/account', { cookie })).headers.get('location')).toBe('/sign-in')
    }
    expect((await site.post('/sign-in', { email: user.email, password: PASSWORD })).status).toBe(400)
    expect((await site.get('/account', { cookie: other.second })).status).toBe(200)
    expect(site.logs.join()).not.toContain(user.email)
  })

  it('needs the right password, and makes no new sign-in to check it', async () => {
    const user = await site.signUp()
    const sessions = () => query('select * from session where "userId" = $1', [user.id])
    const before = await sessions()
    for (const password of ['not the password', '', 'x'.repeat(200)]) {
      const response = await remove(user, password)
      expect(response.status).toBe(400)
      expect(response.headers.getSetCookie()).toEqual([])
      const text = await response.text()
      expect(text).toContain('id="password-error"')
      expect(text).toContain('Wrong password.')
    }
    expect(await sessions()).toEqual(before)
    expect(await exists(user)).toBe(true)
  })

  it('allows 5 tries an hour for each account', async () => {
    const user = await site.signUp()
    for (let i = 0; i < 5; i++) expect((await remove(user, 'not the password')).status).toBe(400)
    expect((await remove(user)).status).toBe(429)
    expect(await exists(user)).toBe(true)
    expect((await remove(await site.signUp())).status).toBe(200)
  })

  it('is done by a person while MultiPaaS Control is set up', async () => {
    const { privateKey } = generateKeyPairSync('ed25519')
    const linked = testApp(database, {
      CONTROL_URL: 'http://localhost:9',
      CONTROL_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      CONTROL_KEY_ID: 'test',
    })
    const user = await site.signUp()
    const asked = await (await linked.get('/account/delete', user)).text()
    expect(asked).toContain('Please write to us to delete your account.')
    expect(asked).not.toContain('action="/account/delete"')
    const response = await linked.post('/account/delete', { password: PASSWORD }, user)
    expect(response.status).toBe(503)
    expect(await response.text()).toContain('Please write to us to delete your account.')
    expect(await exists(user)).toBe(true)
  })
})
