import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLimiter } from '../src/limits.js'
import { nodeForm, testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => void (database = await testDatabase()))
beforeEach(() => database.pool.query('delete from rate_limits'))
afterAll(() => database.pool.end())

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
