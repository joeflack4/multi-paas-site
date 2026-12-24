import { isIP } from 'node:net'
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Config } from './config.js'

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
].join('; ')

export const WEBHOOK_PATH = '/webhooks/stripe'

export function securityHeaders(config: Config): MiddlewareHandler {
  const headers: Record<string, string> = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    // Not no-referrer: browsers would then send "Origin: null" with our own forms
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(config.https ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    ...(config.searchEngines ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
  }
  return async (c, next) => {
    await next()
    for (const [name, value] of Object.entries(headers)) c.res.headers.set(name, value)
    const file = (c.req.path.startsWith('/static/') || c.req.path === '/favicon.svg') && c.res.ok
    c.res.headers.set('Cache-Control', file ? 'public, max-age=3600' : 'no-store')
  }
}

export function originCheck(config: Config, refuse: (c: Context) => Response | Promise<Response>): MiddlewareHandler {
  return async (c, next) => {
    const { method, path } = c.req
    const safe = ['GET', 'HEAD', 'OPTIONS'].includes(method) || (method === 'POST' && path === WEBHOOK_PATH)
    if (!safe && c.req.header('origin') !== config.appUrl) return refuse(c)
    await next()
  }
}

/** What the limits count as one address: an IPv4 address, or an IPv6 /64, which one client often has to itself */
export function addressGroup(address: string) {
  const plain = address.split('%')[0]!
  if (isIP(plain) !== 6) return address
  // The URL parser writes every notation in one way, in groups of hex digits
  const [head, tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split('::')
  const start = head ? head.split(':') : []
  const end = tail ? tail.split(':') : []
  const zeros: string[] = Array(8 - start.length - end.length).fill('0')
  const groups = [...start, ...zeros, ...end]
  // An IPv4 address written as IPv6
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const [high, low] = groups.slice(6).map((group) => parseInt(group, 16)) as [number, number]
    return [high >> 8, high & 255, low >> 8, low & 255].join('.')
  }
  return `${groups.slice(0, 4).join(':')}::/64`
}

export function clientAddress(c: Context, trustProxy: boolean) {
  if (trustProxy) {
    // Only the last entry was added by our own proxy. The client can write the others.
    const last = c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()
    if (last) return addressGroup(last)
  }
  try {
    return addressGroup(getConnInfo(c).remote.address ?? 'unknown')
  } catch {
    return 'unknown'
  }
}
