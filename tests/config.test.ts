import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'

const base = { DATABASE_URL: 'postgres://localhost/x' }
const hosted = { ...base, APP_URL: 'https://site.example', AUTH_SECRET: 'x'.repeat(32) }
const withKey = (key: string, extra = {}) => ({ ...hosted, STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: 'w', ...extra })
const failure = (env: Record<string, string>) => {
  try {
    loadConfig(env)
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('It was accepted')
}

describe('settings', () => {
  it('has safe defaults on localhost', () => {
    const config = loadConfig(base)
    expect(config).toMatchObject({ appUrl: 'http://localhost:3300', port: 3300, payments: 'standin', stripe: null })
    expect(config.searchEngines || config.trustProxy || config.https).toBe(false)
  })

  it('lists every problem at once', () => {
    const message = failure({ APP_URL: 'http://site.example', STRIPE_SECRET_KEY: 'sk_test_1', CONTACT_URL: 'javascript:1' })
    for (const name of ['APP_URL', 'DATABASE_URL', 'AUTH_SECRET', 'STRIPE_WEBHOOK_SECRET', 'CONTACT_URL']) {
      expect(message).toContain(name)
    }
  })

  it('needs a secret away from localhost, and refuses the development one', () => {
    expect(failure({ ...base, APP_URL: 'https://localhost.evil.test' })).toContain('AUTH_SECRET')
    const dev = loadConfig(base).authSecret
    expect(failure({ ...hosted, AUTH_SECRET: dev })).toContain('development')
  })

  it('accepts test keys', () => {
    for (const key of ['sk_test_abc', 'rk_test_abc']) expect(loadConfig(withKey(key)).payments).toBe('test')
  })

  it.each(['sk_live_SECRET123', 'rk_live_SECRET123', 'something_SECRET123', 'SK_TEST_SECRET123', 'pk_test_SECRET123'])(
    'treats %s as live, and never repeats it',
    (key) => {
      for (const allow of ['', 'TRUE', '1', 'yes', ' true']) {
        const message = failure(withKey(key, { ALLOW_LIVE_PAYMENTS: allow }))
        expect(message).toContain('not a test key')
        expect(message).not.toContain('SECRET123')
      }
      expect(loadConfig(withKey(key, { ALLOW_LIVE_PAYMENTS: 'true' })).payments).toBe('live')
    },
  )

  it('always refuses organization keys', () => {
    for (const key of ['sk_org_live_SECRET123', 'sk_org_test_SECRET123']) {
      const message = failure(withKey(key, { ALLOW_LIVE_PAYMENTS: 'true' }))
      expect(message).toContain('organization')
      expect(message).not.toContain('SECRET123')
    }
  })
})
