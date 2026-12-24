import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createStandin } from '../src/payments/standin.js'
import { planStateFor } from '../src/payments/plan.js'
import { nodeForm, testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: ReturnType<typeof testApp>
beforeAll(async () => {
  database = await testDatabase()
  site = testApp(database)
})
afterAll(() => database.pool.end())

const state = (userId: string) => planStateFor(database.pool, userId, 'standin')

async function checkout(user: { cookie: string }) {
  const response = await site.post('/account/checkout', { plan: 'starter' }, user)
  expect(response.status).toBe(303)
  return response.headers.get('location')!
}

describe('the stand-in, over the forms', () => {
  it('goes from choosing a plan to paying, cancelling, resuming and a failed payment', async () => {
    const user = await site.signUp()
    const path = await checkout(user)
    expect(path).toMatch(/^\/standin\/checkout\//)
    expect((await site.get(path, user)).status).toBe(200)

    // Coming back without paying proves nothing
    const back = await (await site.get('/account/plan?from=checkout', user)).text()
    expect(back).toContain('Waiting for confirmation')
    expect((await state(user.id)).state).toBe('none')

    const paid = await site.post(path, { answer: 'pay' }, user)
    expect(paid.headers.get('location')).toBe('/account/plan?from=checkout')
    expect(await state(user.id)).toMatchObject({ state: 'paid', planId: 'starter', endsAt: null })
    expect((await site.post(path, { answer: 'pay' }, user)).status).toBe(404)

    // No second subscription
    expect(await checkout(user)).toBe('/standin/portal')
    expect((await site.post('/account/portal', {}, user)).headers.get('location')).toBe('/standin/portal')
    expect((await site.get('/standin/portal', user)).status).toBe(200)

    await site.post('/standin/portal', { answer: 'cancel' }, user)
    expect((await state(user.id)).endsAt).toBeInstanceOf(Date)
    await site.post('/standin/portal', { answer: 'resume' }, user)
    expect((await state(user.id)).endsAt).toBeNull()
    await site.post('/standin/portal', { answer: 'fail' }, user)
    expect((await state(user.id)).state).toBe('problem')

    const made = await site.post('/nodes', nodeForm(), user)
    expect((await site.get(made.headers.get('location')!, user)).status).toBe(200)
  })

  it('keeps each checkout and subscription to its own account', async () => {
    const owner = await site.signUp()
    const other = await site.signUp()
    const path = await checkout(owner)
    expect((await site.get(path, other)).status).toBe(404)
    expect((await site.post(path, { answer: 'pay' }, other)).status).toBe(404)
    expect((await state(owner.id)).state).toBe('none')
    await site.post(path, { answer: 'pay' }, owner)
    expect((await site.get('/standin/portal', other)).status).toBe(404)
    expect((await site.post('/standin/portal', { answer: 'cancel' }, other)).status).toBe(404)
    expect((await state(owner.id)).endsAt).toBeNull()
    expect((await state(other.id)).state).toBe('none')
  })

  it('replaces an earlier checkout page, and can be cancelled', async () => {
    const user = await site.signUp()
    const first = await checkout(user)
    const second = await checkout(user)
    expect((await site.get(first, user)).status).toBe(404)
    const left = await site.post(second, { answer: 'cancel' }, user)
    expect(left.headers.get('location')).toBe('/account/plan?from=cancelled')
    expect((await state(user.id)).state).toBe('none')
  })

  it('keeps its subscriptions over a restart', async () => {
    const user = await site.signUp()
    await site.post(await checkout(user), { answer: 'pay' }, user)
    const restarted = createStandin(database.pool)
    expect(await restarted.answerPortal(user.id, 'cancel')).toBe(true)
    expect((await state(user.id)).endsAt).toBeInstanceOf(Date)
  })

  it('refuses a plan without a price', async () => {
    const user = await site.signUp()
    for (const plan of ['custom', 'nothing']) {
      expect((await site.post('/account/checkout', { plan }, user)).status).toBe(400)
    }
  })
})
