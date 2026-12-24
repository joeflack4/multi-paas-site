import type Stripe from 'stripe'
import type { Plan } from '../plans.js'

export type Mode = 'standin' | 'test' | 'live'

export class CheckoutBusy extends Error {
  name = 'CheckoutBusy'
}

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
  /** Throws unless the signature is right for these exact bytes */
  readEvent(rawBody: string | Buffer, signature: string): Stripe.Event
  /** As it is now */
  getSubscription(id: string): Promise<Subscription>
}

/** Statuses that a second subscription must not be added to */
export const ONGOING = ['active', 'trialing', 'past_due', 'unpaid']

export const lookupKey = (planId: Plan['id']) => `multipaas_${planId}_monthly`
