import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => void (database = await testDatabase()))
afterAll(() => database.pool.end())

describe('headers', () => {
  it('are on every response, also errors', async () => {
    const site = testApp(database)
    for (const path of ['/', '/guide', '/nothing', '/account', '/api/health', '/robots.txt', '/static/site.css']) {
      const { headers } = await site.get(path)
      expect(headers.get('content-security-policy'), path).toContain("default-src 'none'")
      expect(headers.get('content-security-policy')).toContain(
        "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
      )
      expect(headers.get('x-content-type-options')).toBe('nosniff')
      expect(headers.get('referrer-policy')).toBe('same-origin')
      expect(headers.get('cross-origin-opener-policy')).toBe('same-origin')
      expect(headers.get('permissions-policy')).toBeTruthy()
      expect(headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(headers.get('strict-transport-security')).toBeNull()
    }
  })

  it('add HSTS on https and allow search engines when asked', async () => {
    const env = { APP_URL: 'https://site.example', AUTH_SECRET: 's'.repeat(32), SEARCH_ENGINES: 'allow' }
    const site = testApp(database, env)
    const { headers } = await site.get('/')
    expect(headers.get('strict-transport-security')).toContain('max-age=')
    expect(headers.get('x-robots-tag')).toBeNull()
    expect(await (await site.get('/robots.txt')).text()).toContain('Allow: /')
  })

  it('cache only static files', async () => {
    const site = testApp(database)
    for (const path of ['/', '/account', '/static/nothing.css']) {
      expect((await site.get(path)).headers.get('cache-control'), path).toBe('no-store')
    }
    for (const path of ['/static/site.css', '/favicon.svg']) {
      const response = await site.get(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('cache-control')).toContain('max-age')
    }
  })

  it('serve no dot files and nothing outside public/', async () => {
    const site = testApp(database)
    for (const path of ['/static/.env', '/static/%2e%2e/package.json', '/static/..%2fpackage.json', '/static//etc/hosts']) {
      expect((await site.get(path)).status, path).toBe(404)
    }
  })

  it('hide search engines by default, and answer health', async () => {
    const site = testApp(database)
    expect(await (await site.get('/robots.txt')).text()).toContain('Disallow: /')
    expect(await (await site.get('/api/health')).json()).toEqual({ ok: true })
  })
})

describe('origin check', () => {
  it.each([null, 'null', 'https://other.example', 'http://localhost:3300.evil.test', 'https://localhost:3300', ''])(
    'refuses a post from %s',
    async (origin) => {
      const site = testApp(database)
      for (const path of ['/sign-in', '/sign-out', '/nodes', '/account/checkout', '/webhooks/stripe/', '/nothing']) {
        expect((await site.post(path, {}, { origin })).status, path).toBe(403)
      }
      for (const method of ['PUT', 'DELETE', 'PATCH']) {
        expect((await site.request(method, '/webhooks/stripe', { origin })).status).toBe(403)
      }
    },
  )

  it('lets our own origin and the signed webhook through', async () => {
    const site = testApp(database)
    expect((await site.post('/sign-out')).status).toBe(303)
    expect((await site.post('/webhooks/stripe', {}, { origin: null })).status).toBe(400)
  })

  it('refuses bodies that are too large', async () => {
    const site = testApp(database)
    expect((await site.post('/sign-in', { email: 'a'.repeat(70_000) })).status).toBe(413)
    expect((await site.post('/webhooks/stripe', { a: 'a'.repeat(70_000) })).status).toBe(400)
    expect((await site.post('/webhooks/stripe', { a: 'a'.repeat(1_100_000) })).status).toBe(413)
  })
})
