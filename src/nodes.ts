import { z } from 'zod'
import { queueNode } from './control/outbox.js'
import { transaction, type Pool } from './db.js'
import { contact } from './retention.js'
import type { Mode } from './payments/types.js'
import { DATA_LOCATION, EXPECTED_USE, SENSITIVE_DATA, type FormErrors, type NodeRequestView, type NodeStatus } from './views/types.js'

export const STATUSES: NodeStatus[] = [
  'received', 'in_review', 'needs_customer', 'setting_up', 'ready', 'declined', 'cancelled',
]
const MAX_OPEN = 5

export type NodeForm = Record<'form_id' | 'name' | 'purpose' | 'expected_use' | 'data_location' | 'sensitive_data', string>

export interface NodeRequests {
  create(userId: string, form: NodeForm): Promise<{ id: string } | { errors: FormErrors }>
  list(userId: string): Promise<NodeRequestView[]>
  get(userId: string, id: string): Promise<NodeRequestView | null>
  /** For Joe, not for clients, while Control isn't connected: false when there is no such request */
  setStatus(id: string, status: NodeStatus, note: string | null): Promise<boolean>
}

const isUuid = (value: string) => z.guid().safeParse(value).success

const length = (min: number, max: number, message: string) => z.string().min(min, message).max(max, message)
// Also the two characters that break a line: Control refuses them
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u
const CONTROL_BUT_LINES = /[^\P{Cc}\n\t]/u

const schema = z.object({
  name: length(2, 60, 'Use 2 to 60 characters').refine((value) => !CONTROL.test(value), 'Use plain text'),
  purpose: length(10, 2000, 'Use 10 to 2000 characters').refine(
    (value) => !CONTROL_BUT_LINES.test(value),
    'Use plain text',
  ),
  expected_use: z.enum(Object.keys(EXPECTED_USE) as [keyof typeof EXPECTED_USE], 'Choose one'),
  data_location: z.enum(Object.keys(DATA_LOCATION) as [keyof typeof DATA_LOCATION], 'Choose one'),
  sensitive_data: z.enum(Object.keys(SENSITIVE_DATA) as [keyof typeof SENSITIVE_DATA], 'Choose one'),
})

const COLUMNS = `id, name, purpose, expected_use as "expectedUse", data_location as "dataLocation",
  sensitive_data as "sensitiveData", status, note, node_url as "nodeUrl",
  created_at as "createdAt", updated_at as "updatedAt"`

// create() also queues the request for MultiPaaS Control. Once that is connected, Control decides the status.
export function createNodeRequests(pool: Pool, mode: Mode = 'standin'): NodeRequests {
  return {
    async create(userId, form) {
      const parsed = schema.safeParse({
        ...form,
        name: form.name.trim(),
        // Browsers send line breaks as CRLF
        purpose: form.purpose.replace(/\r\n?/g, '\n').trim(),
      })
      const errors: FormErrors = {}
      for (const issue of parsed.error?.issues ?? []) errors[String(issue.path[0])] ??= issue.message
      if (!isUuid(form.form_id)) errors.form = 'Please reload the page and try again.'
      if (!parsed.success || errors.form) return { errors }
      const data = parsed.data

      return transaction(pool, async (db) => {
        await db.query('select pg_advisory_xact_lock(hashtext($1))', [`nodes:${userId}`])
        const sent = await db.query<{ id: string }>(
          'select id from node_requests where user_id = $1 and form_id = $2',
          [userId, form.form_id],
        )
        if (sent.rows[0]) return { id: sent.rows[0].id }
        const open = await db.query<{ count: number }>(
          `select count(*)::int as count from node_requests
           where user_id = $1 and status not in ('ready', 'declined', 'cancelled')`,
          [userId],
        )
        if (open.rows[0]!.count >= MAX_OPEN) {
          return { errors: { form: `You already have ${MAX_OPEN} requests waiting. We'll get to those first.` } }
        }
        const { rows } = await db.query<{ id: string }>(
          `insert into node_requests (user_id, form_id, name, purpose, expected_use, data_location, sensitive_data)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [userId, form.form_id, data.name, data.purpose, data.expected_use, data.data_location, data.sensitive_data],
        )
        await contact(db, userId)
        await queueNode(db, userId, mode, rows[0]!.id)
        return { id: rows[0]!.id }
      })
    },

    async list(userId) {
      const { rows } = await pool.query<NodeRequestView>(
        `select ${COLUMNS} from node_requests where user_id = $1 order by created_at desc`,
        [userId],
      )
      return rows
    },

    async get(userId, id) {
      if (!isUuid(id)) return null
      const { rows } = await pool.query<NodeRequestView>(
        `select ${COLUMNS} from node_requests where user_id = $1 and id = $2`,
        [userId, id],
      )
      return rows[0] ?? null
    },

    async setStatus(id, status, note) {
      if (!isUuid(id) || !STATUSES.includes(status)) return false
      const result = await pool.query(
        'update node_requests set status = $2, note = $3, updated_at = now() where id = $1',
        [id, status, note],
      )
      return Boolean(result.rowCount)
    },
  }
}
