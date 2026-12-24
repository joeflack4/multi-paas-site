import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

export type Pool = pg.Pool
/** A pool, or one connection from it */
export type Db = pg.Pool | pg.PoolClient

// Works from src/ and from dist/
const MIGRATIONS = new URL('../migrations/', import.meta.url)

// The query that is running or comes next fails, so there is nothing more to do
const ignore = () => {}

export function createPool(connectionString: string) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 10_000 })
  // An idle connection that drops must not stop the server
  pool.on('error', () => console.error(JSON.stringify({ error: 'database connection lost' })))
  // Nor one that someone has out, such as Better Auth: the pool takes its own listener away meanwhile
  pool.on('acquire', (client) => client.on('error', ignore))
  pool.on('release', (_error, client) => client.removeListener('error', ignore))
  return pool
}

export async function transaction<T>(pool: Pool, work: (client: pg.PoolClient) => Promise<T>) {
  const client = await pool.connect()
  let broken = false
  const lost = () => void (broken = true)
  client.on('error', lost)
  try {
    await client.query('begin')
    const result = await work(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback').catch(() => (broken = true))
    throw error
  } finally {
    client.removeListener('error', lost)
    client.release(broken)
  }
}

export async function migrate(pool: Pool) {
  const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith('.sql')).sort()
  const client = await pool.connect()
  client.on('error', ignore)
  try {
    await client.query("select pg_advisory_lock(hashtext('multipaas:migrate'))")
    await client.query(
      'create table if not exists schema_migrations (name text primary key, run_at timestamptz not null default now())',
    )
    for (const file of files) {
      const done = await client.query('select 1 from schema_migrations where name = $1', [file])
      if (done.rowCount) continue
      await client.query('begin')
      try {
        await client.query(await readFile(new URL(file, MIGRATIONS), 'utf8'))
        await client.query('insert into schema_migrations (name) values ($1)', [file])
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw error
      }
    }
  } finally {
    // Closing the connection also frees the lock
    client.removeListener('error', ignore)
    client.release(true)
  }
}
