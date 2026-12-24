import Stripe from 'stripe'
import type { Config } from '../config.js'
import type { Pool } from '../db.js'
import { createStandin } from './standin.js'
import { createStripePayments } from './stripe.js'
import type { Payments } from './types.js'

export function createPayments(config: Config, pool: Pool): Payments {
  if (!config.stripe) return createStandin(pool)
  return createStripePayments({
    // The version that this SDK and its types were made for
    client: new Stripe(config.stripe.secretKey, { apiVersion: Stripe.API_VERSION, telemetry: false, timeout: 20_000 }),
    pool,
    mode: config.payments === 'live' ? 'live' : 'test',
    webhookSecret: config.stripe.webhookSecret,
    appUrl: config.appUrl,
  })
}
