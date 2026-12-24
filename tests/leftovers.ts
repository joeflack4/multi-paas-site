import type { Pool } from '../src/db.js'

// The one exception: a delete row for Control names the account, until it has been sent and removed
const EXCEPT: Record<string, string> = {
  'control_outbox.user_id': "case when kind = 'delete' then '' else user_id end",
  'control_outbox.body': "case when kind = 'delete' then (body - 'customer_id')::text else body::text end",
}

/** The "table.column" of every text or json value in the database that contains one of these */
export async function leftovers(pool: Pool, ...needles: string[]) {
  const { rows: columns } = await pool.query<{ table: string; column: string }>(
    `select table_name as "table", column_name as "column" from information_schema.columns
     where table_schema = 'public' and data_type in ('text', 'jsonb', 'json', 'character varying', 'ARRAY')`,
  )
  const found = []
  for (const { table, column } of columns) {
    const value = EXCEPT[`${table}.${column}`] ?? `"${column}"::text`
    const { rowCount } = await pool.query(
      `select 1 from "${table}" where exists
         (select 1 from unnest($1::text[]) needle where strpos(${value}, needle) > 0)`,
      [needles],
    )
    if (rowCount) found.push(`${table}.${column}`)
  }
  return found.sort()
}
