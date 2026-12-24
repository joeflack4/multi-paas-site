import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createInvite } from '../src/invites.js'
import { cookieOf, nodeForm, PASSWORD, testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
  site = testApp(database)
})
afterAll(() => database.pool.end())

const count = async (email: string) =>
  (await database.pool.query('select 1 from "user" where email = $1', [email])).rowCount
let next = 0
const ip = () => `10.9.0.${next++}`

describe('invitations', () => {
  it('work once, and the email from the form is ignored', async () => {
    const invite = await createInvite(database.pool, 'Invited@Example.com')
    const page = await (await site.get(`/sign-up?invite=${invite}`)).text()
    expect(page).toContain('invited@example.com')
    const form = { invite, password: PASSWORD, email: 'intruder@example.com' }
    expect((await site.post('/sign-up', form, { ip: ip() })).status).toBe(303)
    expect(await count('invited@example.com')).toBe(1)
    expect(await count('intruder@example.com')).toBe(0)
    expect((await site.post('/sign-up', form, { ip: ip() })).status).toBe(400)
    const { rows } = await database.pool.query('select token_hash from invites')
    expect(JSON.stringify(rows)).not.toContain(invite)
    const user = await database.pool.query('select name from "user" where email = $1', ['invited@example.com'])
    expect(user.rows[0].name).toBe('')
  })

  it('make one account when used twice at the same time', async () => {
    const invite = await createInvite(database.pool, 'twice@example.com')
    const form = { invite, password: PASSWORD }
    const both = await Promise.all([site.post('/sign-up', form, { ip: ip() }), site.post('/sign-up', form, { ip: ip() })])
    expect(both.map((response) => response.status).sort()).toEqual([303, 400])
    expect(await count('twice@example.com')).toBe(1)
  })

  it('expire', async () => {
    const invite = await createInvite(database.pool, 'late@example.com')
    await database.pool.query("update invites set expires_at = now() - interval '1 second' where email = 'late@example.com'")
    expect((await site.post('/sign-up', { invite, password: PASSWORD }, { ip: ip() })).status).toBe(400)
    expect(await count('late@example.com')).toBe(0)
  })

  it('are still usable after a password that is too short, or a failure', async () => {
    const invite = await createInvite(database.pool, 'short@example.com')
    expect((await site.post('/sign-up', { invite, password: 'short' }, { ip: ip() })).status).toBe(400)
    expect((await site.post('/sign-up', { invite, password: 'x'.repeat(129) }, { ip: ip() })).status).toBe(400)
    expect((await site.post('/sign-up', { invite, password: PASSWORD }, { ip: ip() })).status).toBe(303)
    const again = await createInvite(database.pool, 'short@example.com')
    expect((await site.post('/sign-up', { invite: again, password: PASSWORD }, { ip: ip() })).status).toBe(400)
    const { rows } = await database.pool.query('select count(*)::int as n from invites where used_at is null')
    expect(rows[0].n).toBeGreaterThan(0)
  })
})

describe('sessions', () => {
  it('use a locked-down cookie, without Secure only on http', async () => {
    const { email } = await site.signUp()
    const response = await site.post('/sign-in', { email, password: PASSWORD }, { ip: ip() })
    const cookie = response.headers.getSetCookie().join()
    expect(cookie).toMatch(/^multipaas\.session_token=/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Max-Age=604800')
    expect(cookie).not.toContain('Secure')
    expect(cookie).not.toContain('session_data')
  })

  it('use a Secure cookie on https', async () => {
    const secure = testApp(database, { APP_URL: 'https://site.example', AUTH_SECRET: 's'.repeat(32) })
    const invite = await createInvite(database.pool, 'https@example.com')
    const response = await secure.post('/sign-up', { invite, password: PASSWORD }, { ip: ip() })
    const cookie = response.headers.getSetCookie().join()
    expect(cookie).toMatch(/^__Secure-multipaas\.session_token=/)
    expect(cookie).toContain('Secure')
    expect((await secure.get('/account', { cookie: cookieOf(response) })).status).toBe(200)
  })

  it('end on the server at sign-out', async () => {
    const { cookie } = await site.signUp()
    expect((await site.get('/account', { cookie })).status).toBe(200)
    expect((await site.get('/sign-in', { cookie })).headers.get('location')).toBe('/account')
    const out = await site.post('/sign-out', {}, { cookie })
    expect(out.headers.getSetCookie().join()).toContain('Max-Age=0')
    // The old cookie, kept by someone, is worth nothing
    const after = await site.get('/account', { cookie })
    expect(after.status).toBe(303)
    expect(after.headers.get('location')).toBe('/sign-in')
  })

  it('store no address and no browser name', async () => {
    const headers = { 'user-agent': 'SpyBrowser', 'x-forwarded-for': '203.0.113.7' }
    const { email } = await site.signUp()
    await site.post('/sign-in', { email, password: PASSWORD }, { ip: ip(), headers })
    const { rows } = await database.pool.query('select "ipAddress", "userAgent" from session')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row).toEqual({ ipAddress: null, userAgent: null })
  })

  it('give the same answer for a wrong password and an unknown email', async () => {
    const { email } = await site.signUp()
    const page = async (address: string) => {
      const response = await site.post('/sign-in', { email: address, password: 'not the password' }, { ip: ip() })
      return [response.status, (await response.text()).replaceAll(address, '')]
    }
    expect(await page(email)).toEqual(await page('nobody@example.com'))
  })

  it('keep emails, tokens and form text out of the log', async () => {
    const own = testApp(database)
    const invite = await createInvite(database.pool, 'private@example.com')
    await own.get(`/sign-up?invite=${invite}`)
    const signed = await own.post('/sign-up', { invite, password: PASSWORD }, { ip: ip() })
    const cookie = cookieOf(signed)
    const made = await own.post('/nodes', nodeForm({ name: 'Private name' }), { cookie })
    await own.get(made.headers.get('location')!, { cookie })
    await own.get('/secret-path@example.com')
    const log = own.logs.join('\n')
    expect(log).toContain('"route":"/nodes/:id"')
    for (const secret of [invite, 'example.com', 'Private name', PASSWORD, '10.9.0', made.headers.get('location')!]) {
      expect(log).not.toContain(secret)
    }
  })

  it('send signed-out visitors of private pages to sign-in', async () => {
    for (const path of ['/account', '/account/plan', '/nodes/new', '/standin/portal']) {
      expect((await site.get(path)).headers.get('location'), path).toBe('/sign-in')
    }
    for (const path of ['/nodes', '/account/checkout', '/account/portal', '/standin/portal']) {
      expect((await site.post(path)).headers.get('location'), path).toBe('/sign-in')
    }
  })
})
