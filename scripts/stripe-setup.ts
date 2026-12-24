// Makes the products, prices and customer portal in Stripe's test mode. Safe to repeat.
import Stripe from 'stripe'
import { lookupKey } from '../src/payments/types.js'
import { PLANS } from '../src/plans.js'
import { loadEnv } from './local.js'

loadEnv()
const key = process.env.STRIPE_SECRET_KEY ?? ''
if (!/^(sk|rk)_test_/.test(key)) {
  console.error('Set STRIPE_SECRET_KEY to a test key (sk_test_ or rk_test_). This script never uses a live key.')
  process.exit(1)
}
const stripe = new Stripe(key, { apiVersion: Stripe.API_VERSION, telemetry: false })

for (const plan of PLANS) {
  if (plan.usdPerMonth === null) continue
  const lookup = lookupKey(plan.id)
  const amount = plan.usdPerMonth * 100
  const found = (await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 })).data[0]
  if (
    found?.unit_amount === amount &&
    found.currency === 'usd' &&
    found.recurring?.interval === 'month' &&
    found.recurring.interval_count === 1
  ) {
    console.log(`${plan.name}: the price is already there (${found.id})`)
    continue
  }
  const productId = `multipaas_${plan.id}`
  const product = await stripe.products.retrieve(productId).catch((error: { code?: string }) => {
    if (error.code !== 'resource_missing') throw error
    return stripe.products.create({ id: productId, name: `MultiPaaS ${plan.name}` })
  })
  const price = await stripe.prices.create({
    product: product.id,
    currency: 'usd',
    unit_amount: amount,
    recurring: { interval: 'month' },
    lookup_key: lookup,
    transfer_lookup_key: true,
    metadata: { multipaas_plan: plan.id },
  })
  console.log(`${plan.name}: made a price of $${plan.usdPerMonth} a month (${price.id})`)
}

const features = {
  subscription_cancel: { enabled: true, mode: 'at_period_end' as const },
  payment_method_update: { enabled: true },
  invoice_history: { enabled: true },
  subscription_update: { enabled: false },
}
const configurations = await stripe.billingPortal.configurations.list({ active: true, limit: 100 })
const ours = configurations.data.find((entry) => entry.metadata?.multipaas === 'portal')
if (ours) {
  await stripe.billingPortal.configurations.update(ours.id, { features })
  console.log(`Customer portal: updated (${ours.id})`)
} else {
  const made = await stripe.billingPortal.configurations.create({ features, metadata: { multipaas: 'portal' } })
  console.log(`Customer portal: made (${made.id})`)
}

console.log(`
Still to do in the Stripe Dashboard: add a webhook for <your address>/webhooks/stripe with these events,
and put its signing secret in STRIPE_WEBHOOK_SECRET:
  checkout.session.completed
  customer.subscription.created, updated, deleted, paused, resumed
  invoice.paid, invoice.payment_failed`)
