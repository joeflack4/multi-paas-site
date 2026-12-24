import type { Pool } from '../src/db.js'

/** The "table.column" of every text or json value in the database that contains one of these */
export async function leftovers(pool: Pool, ...needles: string[]) {
  const { rows: columns } = await pool.query<{ table: string; column: string }>(
    `select table_name as "table", column_name as "column" from information_schema.columns
     where table_schema = 'public' and data_type in ('text', 'jsonb', 'json', 'character varying', 'ARRAY')`,
  )
  const found = []
  for (const { table, column } of columns) {
    const { rowCount } = await pool.query(
      `select 1 from "${table}" where exists
         (select 1 from unnest($1::text[]) needle where strpos("${column}"::text, needle) > 0)`,
      [needles],
    )
    if (rowCount) found.push(`${table}.${column}`)
  }
  return found.sort()
}
