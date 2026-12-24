import type { Db } from '../db.js'
import type { PlanState } from '../views/types.js'
import type { Mode } from './types.js'

const STATE: Record<string, PlanState['state']> = {
  active: 'paid',
  trialing: 'paid',
  past_due: 'problem',
  unpaid: 'problem',
  incomplete: 'pending',
}
const RANK: Record<PlanState['state'], number> = { paid: 3, problem: 2, pending: 1, none: 0 }

export async function planStateFor(db: Db, userId: string, mode: Mode): Promise<PlanState> {
  const { rows } = await db.query<{ plan: PlanState['planId']; status: string; ends: Date | null; period: Date | null }>(
    `select s.plan, s.status, s.ends_at as ends, s.period_ends_at as period
     from subscriptions s join payment_customers c using (customer_id)
     where c.user_id = $1 and c.mode = $2 order by s.updated_at desc`,
    [userId, mode],
  )
  let best: PlanState = { planId: null, state: 'none', endsAt: null, renewsAt: null }
  for (const row of rows) {
    let state = STATE[row.status] ?? 'none'
    if (state === 'paid' && !row.plan) state = 'none'
    if (RANK[state] > RANK[best.state]) {
      best = { planId: row.plan, state, endsAt: row.ends, renewsAt: row.ends ? null : row.period }
    }
  }
  return best
}
