import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import pg from 'pg'
import { start } from '../src/server.js'
import { DATA, loadEnv, RUNNING } from './local.js'
import { findRunning, freePort, startPostgres } from './postgres.js'

loadEnv()
mkdirSync(DATA, { recursive: true })

let stopPostgres = async () => {}
let reused = false
let databaseUrl = process.env.DATABASE_URL

if (!databaseUrl) {
  const passwordFile = `${DATA}/postgres-password`
  if (!existsSync(passwordFile)) writeFileSync(passwordFile, randomBytes(18).toString('hex'), { mode: 0o600 })
  const password = readFileSync(passwordFile, 'utf8')
  const directory = `${DATA}/postgres`
  // Still running after a crash of this script: use it
  const running = findRunning(directory)
  const port = running?.port ?? (await freePort(54330))
  reused = Boolean(running)
  if (running) {
    stopPostgres = async () => void process.kill(running.pid, 'SIGINT')
  } else {
    const postgres = await startPostgres(directory, password, port)
    stopPostgres = () => postgres.stop()
  }
  const base = `postgres://postgres:${password}@127.0.0.1:${port}`
  const admin = new pg.Client(`${base}/postgres`)
  await admin.connect()
  const found = await admin.query("select 1 from pg_database where datname = 'multipaas'")
  if (!found.rowCount) await admin.query('create database multipaas')
  await admin.end()
  databaseUrl = `${base}/multipaas`
}

const { config, stop } = await start({ ...process.env, DATABASE_URL: databaseUrl }).catch(async (error) => {
  // Such as a port that is in use. A Postgres that was running before us stays.
  if (!reused) await stopPostgres()
  throw error
})
if (!process.env.DATABASE_URL) {
  writeFileSync(RUNNING, JSON.stringify({ databaseUrl, appUrl: config.appUrl, control: Boolean(config.control) }), { mode: 0o600 })
}

console.log(`\nThe site: ${config.appUrl}   (payments: ${config.payments})`)
console.log('Invite someone: npm run invite -- someone@example.com\n')

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    await stop().catch(() => {})
    if (!process.env.DATABASE_URL) rmSync(RUNNING, { force: true })
    await stopPostgres()
    process.exit(0)
  })
}
