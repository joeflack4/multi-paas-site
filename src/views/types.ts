// What the server hands to the pages. The server fills these in, and the pages only show them.

/** What every page needs. */
export interface Page {
  /** The signed-in person's email, or null */
  email: string | null
  /** The path now, such as "/nodes", to mark the current link */
  path: string
  payments: 'standin' | 'test' | 'live'
  /** Where "Talk to us" goes, such as "mailto:hello@example.com". Null: not set up yet */
  contactUrl: string | null
}

/** Errors by field name, plus "form" for one about the whole form */
export type FormErrors = Record<string, string>

export interface PlanState {
  planId: 'starter' | 'team' | 'custom' | null
  /** none: never paid, or it ended. pending: the first payment isn't confirmed. paid. problem: a payment failed */
  state: 'none' | 'pending' | 'paid' | 'problem'
  /** Set when it's cancelled and runs until then */
  endsAt: Date | null
  renewsAt: Date | null
}

export const EXPECTED_USE = {
  trying: 'Just trying it out',
  small: 'Up to 1,000 runs a month',
  medium: '1,000 to 20,000 runs a month',
  large: 'More than 20,000 runs a month',
  unsure: "I don't know yet",
} as const

export const DATA_LOCATION = {
  any: 'No special needs',
  us: 'United States',
  eu: 'European Union',
  uk: 'United Kingdom',
  other: 'Somewhere else, or not sure',
} as const

export const SENSITIVE_DATA = {
  none: 'No',
  personal: 'Personal details, such as names or addresses',
  financial: 'Financial data',
  health: 'Health data',
  unsure: "I'm not sure",
} as const

export type NodeStatus = 'received' | 'in_review' | 'needs_customer' | 'setting_up' | 'ready' | 'declined' | 'cancelled'

export interface NodeRequestView {
  id: string
  name: string
  purpose: string
  expectedUse: keyof typeof EXPECTED_USE
  dataLocation: keyof typeof DATA_LOCATION
  sensitiveData: keyof typeof SENSITIVE_DATA
  status: NodeStatus
  /** Where the node is, once it's ready */
  nodeUrl: string | null
  note: string | null
  createdAt: Date
  updatedAt: Date
}

// Each page is a function component in src/views/<file>.tsx with these props:
//
// landing.tsx   Landing({ page })
// auth.tsx      SignIn({ page, errors, email? })              posts email, password to /sign-in
//               SignUp({ page, errors, invite })              posts invite (token), password to /sign-up
//                 invite: { token: string, email: string } | null   (null: ask for the code, and post
//                                                             invite to /sign-up/open)
// account.tsx   Overview({ page, plan, requests })            /account: first steps, their plan, their requests
//               Plans({ page, plan, notice? })                /account/plan: posts plan to /account/checkout,
//                                                             and to /account/portal to manage it
//                 notice: 'returned' | 'cancelled' | null     ('returned': back from paying, not yet confirmed)
//               StandInCheckout({ page, planId, checkoutId }) posts to /standin/checkout/<id> with answer=pay|cancel
//               StandInPortal({ page, plan })                 posts to /standin/portal with answer=cancel|resume|fail
//               DeleteAccount({ page, errors, hasPlan, hasNode, byMail })  /account/delete: posts password there
//               AccountDeleted({ page })
// privacy.tsx   Privacy({ page })                             /privacy: the privacy notice, public
// nodes.tsx     NewNode({ page, formId, errors, values })     /nodes/new: posts form_id, name, purpose,
//                                                             expected_use, data_location, sensitive_data to /nodes
//               NodePage({ page, request })                   /nodes/<id>
// guide.tsx     Guide({ page })                               /guide: getting started, public
// problem.tsx   Problem({ page, status, title, text })        404, 429, 500 and so on
