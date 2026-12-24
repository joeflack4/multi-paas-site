import { connect } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freePort } from '../scripts/postgres.js'
import { start } from '../src/server.js'
import { testDatabase } from './helpers.js'

let database: Awaited<ReturnType<typeof testDatabase>>
let site: Awaited<ReturnType<typeof start>>
beforeAll(async () => {
  database = await testDatabase()
  site = await start({ DATABASE_URL: database.url, PORT: String(await freePort()) })
})
afterAll(async () => {
  await site.stop()
  await database.pool.end()
})

/** Sends the start of a request, then a byte now and then. Resolves with the seconds until the server ends it */
function dribble(head: string) {
  return new Promise<number>((resolve, reject) => {
    const began = Date.now()
    const socket = connect(site.config.port, '127.0.0.1', () => socket.write(head))
    const more = setInterval(() => socket.write('a'), 1000)
    const late = setTimeout(() => socket.destroy(new Error('Still open')), 19_000)
    socket.on('data', () => {})
    socket.on('error', (error) => error.message === 'Still open' && reject(error))
    socket.on('close', () => {
      clearInterval(more)
      clearTimeout(late)
      resolve((Date.now() - began) / 1000)
    })
  })
}

describe('slowly sent requests', () => {
  it('are ended: 10 seconds for the headers, 15 for all', async () => {
    const [headers, body] = await Promise.all([
      dribble('GET / HTTP/1.1\r\nHost: localhost\r\nX-Slow: '),
      dribble(
        'POST /sign-in HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost:3300\r\n' +
          'Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 1000\r\n\r\nemail=',
      ),
    ])
    expect(headers).toBeGreaterThan(8)
    expect(headers).toBeLessThan(13)
    expect(body).toBeGreaterThan(13)
    expect(body).toBeLessThan(18)
  })
})
