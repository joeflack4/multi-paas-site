// Copied exactly from multi-paas-control, src/shared/site-contract.ts at commit b694a9a (contract version 1.3), with the
// checks that it takes from src/shared/checks.ts put in here. Don't edit here.
/** What the public site hands over. The words are in docs/site-contract.md. */
import { z } from 'zod'

// From src/shared/checks.ts
/** Hours that a time zone can be away from UTC. More is no real zone, and a database refuses some of it. */
const MAX_OFFSET_HOURS = 14
/** A real moment between 2000 and 2100. */
const at = z.iso.datetime({ offset: true }).refine((time) => {
  const ms = Date.parse(time)
  if (!(ms >= Date.UTC(2000, 0) && ms < Date.UTC(2101, 0))) return false
  const [, hours, minutes] = /[+-](\d\d):?(\d\d)$/.exec(time) ?? []
  return !hours || Number(hours) * 60 + Number(minutes) <= MAX_OFFSET_HOURS * 60
}, 'must be between 2000 and 2100, at most 14 hours from UTC')

/** One line. No control characters, and no half characters: a database refuses some of them. */
const LINE = /^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]*$/u
/** The same, with tabs and line breaks. */
const LINES = /^(?:[^\p{Cc}\p{Cs}]|[\t\n\r])*$/u

const hex32 = z.string().regex(/^[0-9a-f]{32}$/)
const line = (max: number) => z.string().trim().min(1).max(max).regex(LINE)

export const Payment = z.strictObject({
  provider: line(40), customer_ref: line(200), subscription_ref: line(200).nullable(), status: z.enum(['none', 'trial', 'paid', 'failed']),
  mode: z.enum(['standin', 'test', 'live']), ends_at: at.nullable(),
})
export const SiteRequest = z.strictObject({
  request_id: hex32, kind: z.enum(['new_customer', 'new_node', 'change_plan', 'cancel']), customer_id: line(120),
  company: line(200).nullable(), contact_name: line(200).nullable(), contact_email: z.email().max(254), contact_email_verified: z.boolean(),
  plan: line(60).nullable(), payment: Payment.nullable(),
  node: z.strictObject({
    name: line(60), region: z.enum(['any', 'us', 'eu', 'uk', 'other']).nullable(), use: z.string().max(2000).regex(LINES),
    expected_use: z.enum(['trying', 'small', 'medium', 'large', 'unsure']),
    sensitive_data: z.enum(['none', 'personal', 'financial', 'health', 'unsure']),
  }).nullable(),
  terms_version: line(60).nullable(), created_at: at,
}).refine((r) => r.kind !== 'new_node' || r.node !== null, { path: ['node'], message: 'is needed for new_node' })

export const SitePayment = z.strictObject({ event_id: hex32, customer_id: line(120), plan: line(60).nullable(), payment: Payment, at })
export const SitePaymentTaken = z.object({ event_id: hex32, taken: z.literal(true) })

/** `request_id` null: everything of this customer. */
export const SiteDelete = z.strictObject({ delete_id: hex32, customer_id: line(120), request_id: hex32.nullable(), at })
export const SiteDeleteTaken = z.object({ delete_id: hex32, taken: z.literal(true) })

export const SiteState = z.enum(['received', 'in_review', 'needs_customer', 'setting_up', 'ready', 'declined', 'cancelled'])
export const SiteRequestState = z.object({
  request_id: hex32, state: SiteState, updated_at: at, message: z.string().max(500), node_url: z.url({ protocol: /^https$/ }).nullable(),
})

export type SiteRequest = z.infer<typeof SiteRequest>
export type SiteDelete = z.infer<typeof SiteDelete>
export type SitePayment = z.infer<typeof SitePayment>
export type SiteRequestState = z.infer<typeof SiteRequestState>
