import { createNodeRequests, STATUSES } from '../src/nodes.js'
import type { NodeStatus } from '../src/views/types.js'
import { openDatabase } from './local.js'

const [id, status, note] = process.argv.slice(2)
if (id && !STATUSES.includes(status as NodeStatus)) {
  console.error(`Use: npm run requests -- [<id> <${STATUSES.join('|')}> ["note"]]`)
  process.exit(1)
}
const { pool, control } = await openDatabase()
if (id && control) {
  console.error('MultiPaaS Control is connected, so it decides. Nothing was changed.')
  process.exitCode = 1
} else if (id) {
  // Without a new note, the old one stays
  const old = await pool.query('select note from node_requests where id::text = $1', [id])
  const saved = await createNodeRequests(pool).setStatus(id, status as NodeStatus, note ?? old.rows[0]?.note ?? null)
  console.log(saved ? `Saved: ${status}` : 'No request with that id')
  process.exitCode = saved ? 0 : 1
} else {
  const { rows } = await pool.query(
    `select r.id, r.status, u.email, r.name, r.created_at::date::text as asked
     from node_requests r join "user" u on u.id = r.user_id order by r.created_at`,
  )
  if (rows.length) console.table(rows)
  else console.log('No requests yet')
}
await pool.end()
