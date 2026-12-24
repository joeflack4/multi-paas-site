import { z } from 'zod'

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
  ALLOW_LIVE_PAYMENTS: z.string().optional(),
  CONTACT_URL: optional,
  SEARCH_ENGINES: optional,
  TRUST_PROXY: optional,
})

const parseUrl = (value: string) => (URL.canParse(value) ? new URL(value) : null)

// No message here may repeat a value: some of them are secrets.
export function loadConfig(env: Record<string, string | undefined>): Config {
  const vars = schema.parse(env)
  const problems: string[] = []

  const url = parseUrl(vars.APP_URL ?? 'http://localhost:3300')
  const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1'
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

  const authSecret = vars.AUTH_SECRET ?? (local ? DEV_SECRET : '')
  if (authSecret.length < 32) problems.push('AUTH_SECRET must be at least 32 characters')
  else if (authSecret === DEV_SECRET && !local) problems.push('AUTH_SECRET is the development value: make a new one')

  const key = vars.STRIPE_SECRET_KEY
  const webhookSecret = vars.STRIPE_WEBHOOK_SECRET
  let payments: Config['payments'] = 'standin'
  if (!key !== !webhookSecret) problems.push('Set both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET, or neither')
  if (key) {
    payments = /^(sk|rk)_test_/.test(key) ? 'test' : 'live'
    if (key.startsWith('sk_org_')) problems.push('STRIPE_SECRET_KEY is an organization key, which is never accepted')
    else if (payments === 'live' && env.ALLOW_LIVE_PAYMENTS !== 'true') {
      problems.push('STRIPE_SECRET_KEY is not a test key. Real payments are off unless ALLOW_LIVE_PAYMENTS=true')
    }
  }

  const contact = vars.CONTACT_URL
  if (contact && !['mailto:', 'https:'].includes(parseUrl(contact)?.protocol ?? '')) {
    problems.push('CONTACT_URL must start with mailto: or https:')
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
    searchEngines: vars.SEARCH_ENGINES === 'allow',
    trustProxy: vars.TRUST_PROXY === 'true',
  }
}
