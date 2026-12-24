import Stripe from 'stripe'
import type { Config } from '../config.js'
import type { Pool } from '../db.js'
import { createStandin } from './standin.js'
import { createStripePayments } from './stripe.js'
import type { Payments } from './types.js'

export function createPayments(config: Config, pool: Pool): Payments {
  if (!config.stripe) return createStandin(pool)
  return createStripePayments({
    client: stripeClient(config.stripe.secretKey),
    pool,
    mode: config.payments === 'live' ? 'live' : 'test',
    webhookSecret: config.stripe.webhookSecret,
    appUrl: config.appUrl,
  })
}

// Short, so that a slow Stripe can't hold visitors for long. The leases in stripe.ts and webhook.ts outlast this
export const stripeClient = (secretKey: string) =>
  new Stripe(secretKey, {
    // The version that this SDK and its types were made for
    apiVersion: Stripe.API_VERSION,
    telemetry: false,
    timeout: 8000,
    maxNetworkRetries: 1,
  })
