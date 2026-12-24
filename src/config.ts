import { createPrivateKey } from 'node:crypto'
import { z } from 'zod'
import type { Signer } from './control/sign.js'

export interface Config {
  /** The origin, without a path or a final slash */
  appUrl: string
  https: boolean
  port: number
  databaseUrl: string
  authSecret: string
  stripe: { secretKey: string; webhookSecret: string } | null
  payments: 'standin' | 'test' | 'live'
  contactUrl: string | null
  searchEngines: boolean
  trustProxy: boolean
  /** MultiPaaS Control. Null: not connected, and what it should be told waits */
  control: (Signer & { url: string }) | null
}

const DEV_SECRET = 'local-development-only-secret-not-for-anywhere-else'

const optional = z.string().trim().optional().transform((value) => value || undefined)

const schema = z.object({
  APP_URL: optional,
  PORT: optional,
  DATABASE_URL: optional,
  AUTH_SECRET: optional,
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  CONTACT_URL: optional,
  CONTROL_URL: optional,
  CONTROL_SIGNING_KEY: optional,
  CONTROL_KEY_ID: optional,
})

const parseUrl = (value: string) => (URL.canParse(value) ? new URL(value) : null)
const isLocal = (url: URL) => url.hostname === 'localhost' || url.hostname === '127.0.0.1'

/** An Ed25519 private key as base64 of PKCS#8 DER, else null */
function signingKey(value: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null
  try {
    const key = createPrivateKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'pkcs8' })
    return key.asymmetricKeyType === 'ed25519' ? key : null
  } catch {
    return null
  }
}

// No message here may repeat a value: some of them are secrets.
export function loadConfig(env: Record<string, string | undefined>): Config {
  const vars = schema.parse(env)
  const problems: string[] = []
  const production = env.NODE_ENV === 'production'

  // Exactly as written: a near miss must not be a silent no
  const word = (name: string, ...words: string[]) => {
    const value = env[name] || undefined
    if (value !== undefined && !words.includes(value)) problems.push(`${name} must be ${words.join(' or ')}, or empty`)
    return value
  }
  const allowLive = word('ALLOW_LIVE_PAYMENTS', 'true', 'false') === 'true'
  const searchEngines = word('SEARCH_ENGINES', 'allow') === 'allow'
  const proxy = word('TRUST_PROXY', 'true', 'false')
  if (production && proxy === undefined) problems.push('TRUST_PROXY must be true or false in production')

  const url = parseUrl(vars.APP_URL ?? 'http://localhost:3300')
  const local = url !== null && isLocal(url)
  // Only a localhost address that was given counts in production, not the default one
  const development = local && (!production || vars.APP_URL !== undefined)
  if (production && !vars.APP_URL) problems.push('APP_URL is missing')
  if (!url || !['http:', 'https:'].includes(url.protocol)) problems.push('APP_URL must be an http or https address')
  else {
    if (url.protocol !== 'https:' && !local) problems.push('APP_URL must use https, except on localhost')
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      problems.push('APP_URL must be only the address of the site, without a path, query or password')
    }
  }

  const port = Number(vars.PORT ?? 3300)
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('PORT must be a number from 1 to 65535')

  if (!vars.DATABASE_URL) problems.push('DATABASE_URL is missing')
  else if (!/^postgres(ql)?:\/\//.test(vars.DATABASE_URL)) problems.push('DATABASE_URL must start with postgres://')

  const authSecret = vars.AUTH_SECRET ?? (development ? DEV_SECRET : '')
  if (authSecret.length < 32) problems.push('AUTH_SECRET must be at least 32 characters')
  else if (authSecret === DEV_SECRET && !development) problems.push('AUTH_SECRET is the development value: make a new one')

  const key = vars.STRIPE_SECRET_KEY
  const webhookSecret = vars.STRIPE_WEBHOOK_SECRET
  let payments: Config['payments'] = 'standin'
  if (!key !== !webhookSecret) problems.push('Set both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET, or neither')
  if (key) {
    payments = /^(sk|rk)_test_/.test(key) ? 'test' : 'live'
    if (key.startsWith('sk_org_')) problems.push('STRIPE_SECRET_KEY is an organization key, which is never accepted')
    else if (payments === 'live' && !allowLive) {
      problems.push('STRIPE_SECRET_KEY is not a test key. Real payments are off unless ALLOW_LIVE_PAYMENTS=true')
    }
  }

  const contact = vars.CONTACT_URL
  if (contact && !['mailto:', 'https:'].includes(parseUrl(contact)?.protocol ?? '')) {
    problems.push('CONTACT_URL must start with mailto: or https:')
  }

  const { CONTROL_URL: controlUrl, CONTROL_SIGNING_KEY: controlKey, CONTROL_KEY_ID: keyId } = vars
  let control: Config['control'] = null
  if (controlUrl || controlKey || keyId) {
    if (!controlUrl || !controlKey || !keyId) {
      problems.push('Set all of CONTROL_URL, CONTROL_SIGNING_KEY and CONTROL_KEY_ID, or none')
    }
    const to = controlUrl ? parseUrl(controlUrl) : null
    const safe = to && (to.protocol === 'https:' || (to.protocol === 'http:' && isLocal(to)))
    const bare = to && to.pathname === '/' && !to.search && !to.hash && !to.username && !to.password
    if (controlUrl && !(safe && bare)) {
      problems.push('CONTROL_URL must be only an https address (http on localhost), without a path or query')
    }
    const key = controlKey ? signingKey(controlKey) : null
    if (controlKey && !key) problems.push('CONTROL_SIGNING_KEY must be an Ed25519 private key, PKCS#8 DER in base64')
    if (keyId && !/^[\w.-]{1,64}$/.test(keyId)) problems.push('CONTROL_KEY_ID must be up to 64 letters, digits, . _ or -')
    if (to && key && keyId) control = { url: to.origin, key, keyId }
  }

  if (problems.length) throw new Error(`Settings are wrong:\n- ${problems.join('\n- ')}`)

  return {
    appUrl: url!.origin,
    https: url!.protocol === 'https:',
    port,
    databaseUrl: vars.DATABASE_URL!,
    authSecret,
    stripe: key && webhookSecret ? { secretKey: key, webhookSecret } : null,
    payments,
    contactUrl: contact ?? null,
    searchEngines,
    trustProxy: proxy === 'true',
    control,
  }
}
