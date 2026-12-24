import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createInvite } from '../src/invites.js'
import { INVITE_DAYS, KNOWN_DAYS, REQUEST_YEARS, SESSION_DAYS, SIGNED_IN_DAYS } from '../src/retention.js'
import { testApp, testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => void (database = await testDatabase()))
afterAll(() => database.pool.end())

const read = async (env: Record<string, string> = {}) =>
  (await (await testApp(database, env).get('/privacy')).text()).replaceAll('&#39;', "'")

describe('the privacy notice', () => {
  it('is open to all, and linked from every page and the sign-up form', async () => {
    const site = testApp(database)
    expect((await site.get('/privacy')).status).toBe(200)
    for (const path of ['/', '/guide', '/sign-in', '/privacy', '/nothing-here']) {
      expect(await (await site.get(path)).text(), path).toContain('<a href="/privacy">Privacy</a>')
    }
    const invite = await createInvite(database.pool, 'reader@example.com')
    const form = await (await site.post('/sign-up/open', { invite })).text()
    expect(form).toContain('<a href="/privacy">How we handle your data</a>')
  })

  it('says the times that the clean-up uses', async () => {
    const page = await read()
    for (const said of [
      `An invitation: ${INVITE_DAYS} days after`,
      `for ${SIGNED_IN_DAYS} days at most`,
      `${SESSION_DAYS} days at most.`,
      `or ${REQUEST_YEARS} years after your last sign-in`,
      `Up to ${KNOWN_DAYS} days`,
    ]) expect(page).toContain(said)
  })

  it.each([
    ['mailto:hello@example.com?subject=Hi', '<a href="mailto:hello@example.com?subject=Hi">hello@example.com</a>'],
    ['https://example.com/contact', '<a href="https://example.com/contact">our contact page</a>'],
    ['', 'the person who invited you'],
  ])('says whom to write to with CONTACT_URL=%s', async (url, shown) => {
    const page = await read({ CONTACT_URL: url })
    expect(page).toContain(`Write to ${shown} about anything here.`)
    expect(page).toContain(`Write to ${shown} to see what we have about you`)
  })

  it('keeps the table a table', async () => {
    const page = await read()
    expect(page).toContain('<table class="kept" role="table">')
    expect(page.match(/role="rowheader"/g)).toHaveLength(7)
  })
})
