import type Stripe from 'stripe'
import type { Plan } from '../plans.js'

export type Mode = 'standin' | 'test' | 'live'

export class CheckoutBusy extends Error {
  name = 'CheckoutBusy'
}

/** One at a time for each account: opening a payment page, and deleting the account */
export const checkoutLease = (mode: Mode, userId: string) => `checkout:${mode}:${userId}`
// Longer than the work can take: 5 calls to Stripe, each at most two tries of 8 seconds
export const CHECKOUT_SECONDS = 150

export interface Subscription {
  id: string
  customerId: string
  status: string
  /** Null: a price that isn't one of our plans */
  plan: Plan['id'] | null
  /** Set when it's cancelled and runs until then */
  endsAt: Date | null
  periodEndsAt: Date | null
}

export interface Payments {
  mode: Mode
  startCheckout(order: { userId: string; email: string; plan: Plan }): Promise<string>
  portalUrl(userId: string): Promise<string>
  /** Ends this account's plan at once, without a refund. Throws unless that's sure */
  end(userId: string): Promise<void>
  /** Throws unless the signature is right for these exact bytes */
  readEvent(rawBody: string | Buffer, signature: string): Stripe.Event
  /** As it is now */
  getSubscription(id: string): Promise<Subscription>
}

/** Statuses that a second subscription must not be added to */
export const ONGOING = ['active', 'trialing', 'past_due', 'unpaid']

export const lookupKey = (planId: Plan['id']) => `multipaas_${planId}_monthly`
