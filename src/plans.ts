// EXAMPLE PRICES. Joe hasn't decided them yet: see the issue "Decide the plans and prices".
// While this is true, every page that shows a price says that it's an example.
export const PRICES_ARE_EXAMPLES = true

export interface Plan {
  id: 'starter' | 'team' | 'custom'
  name: string
  /** In whole US dollars a month. Null: agreed with each client, so there is no checkout. */
  usdPerMonth: number | null
  for: string
  includes: string[]
}

export const PLANS: Plan[] = [
  {
    id: 'starter',
    name: 'Starter',
    usdPerMonth: 49,
    for: 'One app with its first agent',
    includes: ['Your own node and database', 'One app', 'Approvals, cost limits and run history', 'Help by email'],
  },
  {
    id: 'team',
    name: 'Team',
    usdPerMonth: 199,
    for: 'Several agents that people rely on',
    includes: ['Everything in Starter', 'Up to three apps', 'Help with your first agent', 'Help with your test cases'],
  },
  {
    id: 'custom',
    name: 'Custom',
    usdPerMonth: null,
    for: 'Your own hosting, or special needs for data',
    includes: ['Runs where you need it', 'The engine inside your own Python app, if you want', 'Terms that we agree together'],
  },
]

export const findPlan = (id: unknown) => PLANS.find((plan) => plan.id === id)
