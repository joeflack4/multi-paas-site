import { betterAuth, APIError } from 'better-auth'
import type { Config } from './config.js'
import type { Pool } from './db.js'
import { SIGNED_IN_DAYS } from './retention.js'

export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 128

// A password hash keeps one of Node's 4 worker threads busy, and files need them too
const HASHING = 2
const WAITING = 20
let running = 0
const queue: (() => void)[] = []

export class TooBusy extends Error {
  name = 'TooBusy'
}

/** Runs the work when it's its turn, or throws TooBusy at once when too many wait */
export async function hashing<T>(work: () => Promise<T>) {
  if (running < HASHING) running++
  else if (queue.length < WAITING) await new Promise<void>((resolve) => queue.push(resolve))
  else throw new TooBusy('Busy')
  try {
    return await work()
  } finally {
    // The turn goes straight to the next one
    const next = queue.shift()
    if (next) next()
    else running--
  }
}

function create(pool: Pool, config: Config) {
  return betterAuth({
    database: pool,
    baseURL: config.appUrl,
    secret: config.authSecret,
    emailAndPassword: { enabled: true, minPasswordLength: PASSWORD_MIN, maxPasswordLength: PASSWORD_MAX },
    session: { expiresIn: SIGNED_IN_DAYS * 24 * 60 * 60, disableSessionRefresh: true, cookieCache: { enabled: false } },
    advanced: {
      cookiePrefix: 'multipaas',
      useSecureCookies: config.https,
      ipAddress: { disableIpTracking: true },
    },
    databaseHooks: {
      session: { create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) } },
    },
    telemetry: { enabled: false },
    // Its messages can hold email addresses
    logger: { disabled: true },
  })
}

// auth.handler is never mounted. So Better Auth checks no origin and limits nothing: security.ts and limits.ts do.
export function createAuth(pool: Pool, config: Config) {
  const auth = create(pool, config)

  // Only the cookie goes in, so that nothing about the browser reaches the library
  const only = (cookie: string | undefined) => new Headers(cookie ? { cookie } : {})

  return {
    async session(cookie: string | undefined) {
      const { headers, response } = await auth.api.getSession({ headers: only(cookie), returnHeaders: true })
      const user = response ? { id: response.user.id, email: response.user.email } : null
      return { user, cookies: headers.getSetCookie() }
    },
    /** The new cookies and who it is, or null when the email or password is wrong */
    async signIn(email: string, password: string) {
      try {
        const body = { email, password }
        const { headers, response } = await hashing(() => auth.api.signInEmail({ body, returnHeaders: true }))
        return { cookies: headers.getSetCookie(), userId: response.user.id }
      } catch (error) {
        if (error instanceof APIError && error.statusCode < 500) return null
        throw error
      }
    },
    async signUp(email: string, password: string) {
      const body = { email, password, name: '' }
      const { headers, response } = await hashing(() => auth.api.signUpEmail({ body, returnHeaders: true }))
      return { cookies: headers.getSetCookie(), userId: response.user.id }
    },
    /** For the signed-in person of this cookie. Makes no new session */
    async verifyPassword(cookie: string | undefined, password: string) {
      try {
        await hashing(() => auth.api.verifyPassword({ body: { password }, headers: only(cookie) }))
        return true
      } catch (error) {
        if (error instanceof APIError && error.statusCode < 500) return false
        throw error
      }
    },
    async signOut(cookie: string | undefined) {
      const { headers } = await auth.api.signOut({ headers: only(cookie), returnHeaders: true })
      return headers.getSetCookie()
    },
  }
}
