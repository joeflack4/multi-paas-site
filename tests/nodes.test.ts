import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createNodeRequests } from '../src/nodes.js'
import { nodeForm, testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
  site = testApp(database)
})
afterAll(() => database.pool.end())

const count = async (userId: string) =>
  (await database.pool.query('select 1 from node_requests where user_id = $1', [userId])).rowCount

describe('node requests', () => {
  it('make one request from a form that is sent twice', async () => {
    const user = await site.signUp()
    const form = nodeForm()
    const both = await Promise.all([site.post('/nodes', form, user), site.post('/nodes', form, user)])
    expect(both[0]!.headers.get('location')).toBe(both[1]!.headers.get('location'))
    expect(await count(user.id)).toBe(1)
  })

  it('allow 5 that are waiting, and more once one is ready', async () => {
    const user = await site.signUp()
    const results = await Promise.all(Array.from({ length: 7 }, () => site.post('/nodes', nodeForm(), user)))
    expect(results.filter((response) => response.status === 303)).toHaveLength(5)
    expect(await count(user.id)).toBe(5)
    const nodes = createNodeRequests(database.pool)
    const [first] = await nodes.list(user.id)
    expect(await nodes.setStatus(first!.id, 'ready', 'Done')).toBe(true)
    expect((await site.post('/nodes', nodeForm(), user)).status).toBe(303)
  })

  it.each([
    { name: 'a' },
    { name: 'a'.repeat(61) },
    { name: 'two\nlines' },
    { purpose: 'too short' },
    { purpose: 'a'.repeat(2001) },
    { purpose: 'a null \u0000 character here' },
    { name: 'two\u2028lines' },
    { expected_use: 'constructor' },
    { data_location: '' },
    { sensitive_data: '' },
    { sensitive_data: 'toString' },
    { form_id: 'not-a-uuid' },
  ] as Record<string, string>[])('refuse bad input %o', async (fields) => {
    const user = await site.signUp()
    expect((await site.post('/nodes', nodeForm(fields), user)).status).toBe(400)
    expect(await count(user.id)).toBe(0)
  })

  it('accept line breaks and tabs in the purpose, and trim', async () => {
    const user = await site.signUp()
    await site.post('/nodes', nodeForm({ name: '  Spaced  ', purpose: 'first line\r\n\tsecond line' }), user)
    const [request] = await createNodeRequests(database.pool).list(user.id)
    expect(request).toMatchObject({ name: 'Spaced', purpose: 'first line\n\tsecond line' })
  })

  it('show what was typed as text, not as HTML', async () => {
    const user = await site.signUp()
    const evil = '<script>alert(1)</script>'
    const made = await site.post('/nodes', nodeForm({ name: evil, purpose: `${evil} ${evil}` }), user)
    for (const path of [made.headers.get('location')!, '/account']) {
      const page = await (await site.get(path, user)).text()
      expect(page).toContain('&lt;script&gt;')
      expect(page).not.toContain(evil)
    }
    const bad = await (await site.post('/nodes', nodeForm({ name: `"${evil}`, purpose: 'x' }), user)).text()
    expect(bad).not.toContain(evil)
  })

  it('are invisible to other accounts', async () => {
    const owner = await site.signUp()
    const other = await site.signUp()
    const made = await site.post('/nodes', nodeForm({ name: 'Owners secret node' }), owner)
    const path = made.headers.get('location')!
    expect((await site.get(path, owner)).status).toBe(200)
    expect((await site.get(path, other)).status).toBe(404)
    expect(await (await site.get('/account', other)).text()).not.toContain('Owners secret node')
    expect((await site.get('/nodes/not-a-uuid', owner)).status).toBe(404)
    expect((await site.get('/nodes/00000000-0000-0000-0000-000000000000', owner)).status).toBe(404)
  })
})
