import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createInvite } from '../src/invites.js'
import { KNOWN_DAYS } from '../src/retention.js'
import { nodeForm, testApp, testDatabase, PASSWORD } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
  site = testApp(database)
})
afterAll(() => database.pool.end())
beforeEach(() => database.pool.query('delete from clean_ups'))

const query = async (sql: string, values: unknown[] = []) => (await database.pool.query(sql, values)).rows
const count = async (sql: string, values: unknown[] = []) => Number((await query(sql, values))[0].count)
const run = () => site.get('/api/clean-up')
const answer = async () => (await (await run()).json()) as { ok: boolean; at: string }

type User = Awaited<ReturnType<typeof site.signUp>>
async function ask(user: User) {
  await site.post('/nodes', nodeForm(), user)
  return (await query('select id from node_requests where user_id = $1', [user.id]))[0].id as string
}
const age = async (user: User, request: string, contact: string) => {
  await query('update node_requests set updated_at = now() - $2::interval where user_id = $1', [user.id, request])
  await query('update last_contact set at = now() - $2::interval where user_id = $1', [user.id, contact])
}
const requests = (user: User) => count('select count(*) from node_requests where user_id = $1', [user.id])

describe('old data', () => {
  it('goes when a request and the last contact are both over 2 years old', async () => {
    const [old, recentRequest, recentContact, young] = await Promise.all([1, 2, 3, 4].map(() => site.signUp()))
    for (const user of [old, recentRequest, recentContact, young]) await ask(user!)
    await age(old!, '2 years 1 day', '2 years 1 day')
    await age(recentRequest!, '1 year 11 months', '2 years 1 day')
    await age(recentContact!, '2 years 1 day', '1 year 11 months')
    expect((await run()).status).toBe(200)
    expect(await requests(old!)).toBe(0)
    // What was kept for Control about it is gone too, and the account stays
    expect(await count("select count(*) from control_outbox where user_id = $1 and body::text like '%orders%'", [old!.id])).toBe(0)
    expect(await count('select count(*) from "user" where id = $1', [old!.id])).toBe(1)
    for (const user of [recentRequest, recentContact, young]) expect(await requests(user!)).toBe(1)
  })

  it('stays for a client who still pays', async () => {
    const user = await site.signUp()
    await ask(user)
    const checkout = await site.post('/account/checkout', { plan: 'starter' }, user)
    await site.post(checkout.headers.get('location')!, { answer: 'pay' }, user)
    await age(user, '3 years', '3 years')
    await run()
    expect(await requests(user)).toBe(1)
  })

  it('counts from the last sign-in', async () => {
    const user = await site.signUp()
    await ask(user)
    await age(user, '3 years', '3 years')
    expect((await site.post('/sign-in', { email: user.email, password: PASSWORD })).status).toBe(303)
    await run()
    expect(await requests(user)).toBe(1)
  })

  it('goes for ended sessions, and signed-in people stay signed in', async () => {
    const [ended, present] = [await site.signUp(), await site.signUp()]
    await query('update session set "expiresAt" = now() - interval \'1 minute\' where "userId" = $1', [ended.id])
    await run()
    expect(await count('select count(*) from session where "userId" = $1', [ended.id])).toBe(0)
    expect((await site.get('/account', present)).status).toBe(200)
  })

  it('goes for invitations 30 days after they were used or ended', async () => {
    await query('delete from invites')
    for (const [email, change] of [
      ['open', "created_at = now()"],
      ['ended-lately', "expires_at = now() - interval '29 days'"],
      ['ended-long-ago', "expires_at = now() - interval '31 days'"],
      ['used-long-ago', "used_at = now() - interval '31 days', expires_at = now() - interval '20 days'"],
    ]) {
      await createInvite(database.pool, `${email}@example.com`)
      await query(`update invites set ${change} where email = $1`, [`${email}@example.com`])
    }
    await run()
    const left = await query('select email from invites order by email')
    expect(left.map((row) => row.email)).toEqual(['ended-lately@example.com', 'open@example.com'])
  })

  it('goes from messages that Control refused', async () => {
    const user = await site.signUp()
    await query("update control_outbox set refused = 'invalid', created_at = now() - interval '31 days' where user_id = $1", [user.id])
    await run()
    expect(await query('select body from control_outbox where user_id = $1', [user.id])).toEqual([{ body: {} }])
  })
})

describe('known sign-ins', () => {
  it('go after their days', async () => {
    await query('delete from known_sign_ins')
    for (const [key, days] of [['lately', KNOWN_DAYS - 1], ['long-ago', KNOWN_DAYS + 1]]) {
      await query('insert into known_sign_ins (key, at) values ($1, now() - make_interval(days => $2))', [key, days])
    }
    await run()
    expect(await query('select key from known_sign_ins')).toEqual([{ key: 'lately' }])
  })
})

describe('the clean-up', () => {
  it('runs once a day, and says when', async () => {
    const first = await answer()
    expect(first.ok).toBe(true)
    expect(await answer()).toEqual(first)
    await query("update clean_ups set ended_at = now() - interval '20 hours 1 minute'")
    expect((await answer()).at).not.toBe(first.at)
  })

  it('answers an error when it fails, deletes nothing by half, and is tried again', async () => {
    const user = await site.signUp()
    await query('update session set "expiresAt" = now() - interval \'1 day\' where "userId" = $1', [user.id])
    await query('alter table known_sign_ins rename to elsewhere')
    expect((await run()).status).toBe(500)
    expect(await count('select count(*) from session where "userId" = $1', [user.id])).toBe(1)
    expect((await run()).status).toBe(503)
    await query('alter table elsewhere rename to known_sign_ins')
    await query("update clean_ups set started_at = now() - interval '61 seconds'")
    expect((await run()).status).toBe(200)
    expect(await count('select count(*) from session where "userId" = $1', [user.id])).toBe(0)
  })

  it('logs only numbers', async () => {
    const email = `${randomUUID()}@example.com`
    await site.signUp(email)
    await run()
    const line = site.logs.filter((entry) => entry.includes('discarded')).at(-1)!
    expect(Object.values(JSON.parse(line).discarded).every(Number.isInteger)).toBe(true)
  })
})
