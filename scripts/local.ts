// What the scripts share: the settings file, and how they find the database that `npm run dev` started.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createPool, migrate } from '../src/db.js'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const DATA = `${ROOT}.data`
export const RUNNING = `${DATA}/dev.json`

export function loadEnv() {
  if (existsSync(`${ROOT}.env`)) process.loadEnvFile(`${ROOT}.env`)
}

export async function openDatabase() {
  loadEnv()
  const dev: { databaseUrl?: string; appUrl?: string } = existsSync(RUNNING)
    ? JSON.parse(readFileSync(RUNNING, 'utf8'))
    : {}
  const url = process.env.DATABASE_URL || dev.databaseUrl
  if (!url) throw new Error('No database. Run `npm run dev` first, or set DATABASE_URL.')
  const pool = createPool(url)
  await migrate(pool)
  return { pool, appUrl: process.env.APP_URL || dev.appUrl || 'http://localhost:3300' }
}
