import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool, migrate, transaction } from '../src/db.js'
import { testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => void (database = await testDatabase()))
afterAll(() => database.pool.end())

/** A pool that adds no listener of its own to a connection that is out */
function barePool() {
  const pool = new pg.Pool({ connectionString: database.url, max: 1 })
  pool.on('error', () => {})
  return pool
}

/** As when the database drops the connection while nothing is being asked */
async function drop(client: pg.PoolClient) {
  await database.pool.query('select pg_terminate_backend($1)', [(client as unknown as { processID: number }).processID])
  await sleep(200)
}

describe('a dropped connection', () => {
  it('fails only its transaction, and is thrown away', async () => {
    const pool = barePool()
    const work = transaction(pool, async (db) => {
      await drop(db)
      await db.query('select 1')
    })
    await expect(work).rejects.toThrow()
    expect(pool.totalCount).toBe(0)
    expect((await pool.query('select 1')).rowCount).toBe(1)
    await pool.end()
  })

  it('leaves no listener behind on a connection that is used again', async () => {
    const pool = barePool()
    const listeners = () => transaction(pool, async (db) => db.listenerCount('error'))
    const first = await listeners()
    expect(await listeners()).toBe(first)
    await pool.end()
  })

  it('fails only the migration', async () => {
    const pool = barePool()
    const connect = pool.connect.bind(pool)
    pool.connect = (async () => {
      const client = await connect()
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>
      client.query = (async (text: string, values?: unknown[]) => {
        const result = await query(text, values)
        if (text.includes('pg_advisory_lock')) await drop(client)
        return result
      }) as typeof client.query
      return client
    }) as typeof pool.connect
    await expect(migrate(pool)).rejects.toThrow()
    await pool.end()
  })

  // Such as one that Better Auth took
  it('does not stop the process when someone else has it out', async () => {
    const pool = createPool(database.url)
    const client = await pool.connect()
    await drop(client)
    await expect(client.query('select 1')).rejects.toThrow()
    client.release(true)
    await pool.end()
  })
})
