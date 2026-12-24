import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInvite } from '../src/invites.js'
import { hashing, TooBusy } from '../src/auth.js'
import { createLimiter } from '../src/limits.js'
import { cleanUp } from '../src/retention.js'
import { addressGroup } from '../src/security.js'
import { nodeForm, PASSWORD, testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => void (database = await testDatabase()))
// The clock stands still at the start of an hour, so that no test runs over the end of a limit's window
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'], now: Math.floor(Date.now() / 3600_000) * 3600_000 }))
beforeEach(() => database.pool.query('delete from rate_limits'))
afterAll(async () => {
  vi.useRealTimers()
  await database.pool.end()
})

const attempt = (email: string) => ({ email, password: 'wrong password here' })

describe('limits', () => {
  it('counts tries made at the same time exactly', async () => {
    const hit = createLimiter(database.pool, 's'.repeat(32))
    const rule = { what: 'x', max: 5, seconds: 60 }
    const waits = await Promise.all(Array.from({ length: 12 }, () => hit(rule, 'someone')))
    expect(waits.filter((wait) => wait === 0)).toHaveLength(5)
  })

  it('stops sign-in after 10 tries for one email and address, and keeps no address or email', async () => {
    const site = testApp(database)
    for (let i = 0; i < 10; i++) expect((await site.post('/sign-in', attempt('a@example.com'))).status).toBe(400)
    const stopped = await site.post('/sign-in', attempt('A@example.com '))
    expect(stopped.status).toBe(429)
    expect(Number(stopped.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await site.post('/sign-in', attempt('a@example.com'), { ip: '10.0.0.2' })).status).toBe(400)
    const { rows } = await database.pool.query('select key from rate_limits')
    expect(JSON.stringify(rows)).not.toMatch(/example\.com|10\.0\.0/)
  })

  it('stops one address after 30 tries, and one email after 50', async () => {
    const site = testApp(database)
    for (let i = 0; i < 30; i++) await site.post('/sign-in', attempt(`${i}@example.com`))
    expect((await site.post('/sign-in', attempt('new@example.com'))).status).toBe(429)
    for (let i = 0; i < 50; i++) await site.post('/sign-in', attempt('victim@example.com'), { ip: `10.1.0.${i}` })
    expect((await site.post('/sign-in', attempt('victim@example.com'), { ip: '10.2.0.1' })).status).toBe(429)
  })

  it('ignores X-Forwarded-For without TRUST_PROXY', async () => {
    const site = testApp(database)
    const statuses = []
    for (let i = 0; i < 11; i++) {
      const headers = { 'x-forwarded-for': `1.2.3.${i}` }
      statuses.push((await site.post('/sign-up', {}, { headers })).status)
    }
    expect(statuses.at(-1)).toBe(429)
  })

  it('uses only the last X-Forwarded-For entry with TRUST_PROXY', async () => {
    const site = testApp(database, { TRUST_PROXY: 'true' })
    const send = (value: string, ip?: string) => site.post('/sign-up', {}, { ip, headers: { 'x-forwarded-for': value } })
    for (let i = 0; i < 10; i++) await send(`1.2.3.${i}, 9.9.9.9`, `10.3.0.${i}`)
    expect((await send('5.5.5.5, 9.9.9.9')).status).toBe(429)
    expect((await send('9.9.9.9, 8.8.8.8')).status).toBe(400)
  })

  it.each([
    ['2001:db8:1:2::1', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:3::1'],
    ['::1', '0:0:0:0:0:0:0:2', '0:0:0:1::1'],
    ['fe80::1%en0', 'fe80::abcd:1.2.3.4', 'fe81::1'],
    ['10.6.0.1', '::ffff:10.6.0.1', '10.6.0.2'],
    ['::FFFF:a06:1', '0:0:0:0:0:ffff:10.6.0.1', '::ffff:10.6.0.2'],
  ])('counts %s and %s as one, and %s as another', (one, same, other) => {
    expect(addressGroup(one)).toBe(addressGroup(same))
    expect(addressGroup(one)).not.toBe(addressGroup(other))
  })

  it('counts an IPv6 /64 as one address', async () => {
    const site = testApp(database, { TRUST_PROXY: 'true' })
    const send = (address: string) => site.post('/sign-up', {}, { headers: { 'x-forwarded-for': address } })
    for (let i = 0; i < 10; i++) await send(`2001:db8:5:5::${i + 1}`)
    expect((await send('2001:db8:5:5:abcd::')).status).toBe(429)
    expect((await send('2001:db8:5:6::1')).status).toBe(400)
  })

  const attack = async (site: ReturnType<typeof testApp>, email: string) => {
    for (let i = 0; i < 50; i++) await site.post('/sign-in', attempt(email), { ip: `10.8.0.${i}` })
    expect((await site.post('/sign-in', attempt(email), { ip: '10.8.1.1' })).status).toBe(429)
  }

  it('lets the owner in from an address that has signed in rightly, while others try the email', async () => {
    const site = testApp(database)
    const { email } = await site.signUp('owner@example.org', '10.7.0.1')
    const signIn = (ip: string) => site.post('/sign-in', { email, password: PASSWORD }, { ip })
    expect((await signIn('2001:db8:7:7::1')).status).toBe(303)
    const stranger = await site.signUp('stranger@example.org', '10.7.0.9')
    await attack(site, email)
    // From the sign-up, and from anywhere in the /64 of the sign-in
    expect((await signIn('10.7.0.1')).status).toBe(303)
    expect((await signIn('2001:db8:7:7::2')).status).toBe(303)
    // Another account's address isn't known for this one
    expect(stranger.email).not.toBe(email)
    expect((await signIn('10.7.0.9')).status).toBe(429)
    // It still has the limit for the two together
    for (let i = 0; i < 10; i++) await site.post('/sign-in', attempt(email), { ip: '10.7.0.1' })
    expect((await signIn('10.7.0.1')).status).toBe(429)

    const { rows } = await database.pool.query('select key from known_sign_ins')
    expect(JSON.stringify(rows)).not.toMatch(/example|10\.7|db8/)
    await database.pool.query("update known_sign_ins set at = now() - interval '91 days'")
    expect((await signIn('2001:db8:7:7::1')).status).toBe(429)
    await cleanUp(database.pool, () => {})
    expect((await database.pool.query('select 1 from known_sign_ins')).rowCount).toBe(0)
  })

  it('runs 2 password hashes at a time, and lets 20 wait', async () => {
    const site = testApp(database)
    const { email } = await site.signUp()
    let running = 0
    let most = 0
    let finish!: () => void
    const held = new Promise<void>((resolve) => (finish = resolve))
    const work = async () => {
      most = Math.max(most, ++running)
      await held
      running--
    }
    const all = Array.from({ length: 22 }, () => hashing(work))
    await expect(hashing(work)).rejects.toThrow(TooBusy)

    const invite = await createInvite(database.pool, 'busy@example.org')
    for (const [path, form] of [
      ['/sign-in', { email, password: PASSWORD }],
      ['/sign-up', { invite, password: PASSWORD }],
    ] as const) {
      const response = await site.post(path, form, { ip: '10.9.9.9' })
      expect(response.status, path).toBe(503)
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
    }
    finish()
    await Promise.all(all)
    expect(most).toBe(2)
    // The invitation is still good
    expect((await site.post('/sign-up', { invite, password: PASSWORD }, { ip: '10.9.9.9' })).status).toBe(303)
  })

  it('limits node requests by account', async () => {
    const site = testApp(database)
    const { cookie } = await site.signUp()
    for (let i = 0; i < 10; i++) await site.post('/nodes', nodeForm(), { cookie, ip: `10.4.0.${i}` })
    expect((await site.post('/nodes', nodeForm(), { cookie, ip: '10.5.0.1' })).status).toBe(429)
  })

  it('limits checkout and portal together', async () => {
    const site = testApp(database)
    const { cookie } = await site.signUp()
    for (let i = 0; i < 20; i++) expect((await site.post('/account/portal', {}, { cookie })).status).toBe(303)
    expect((await site.post('/account/checkout', { plan: 'starter' }, { cookie })).status).toBe(429)
  })
})
