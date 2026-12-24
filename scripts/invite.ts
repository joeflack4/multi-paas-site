import { createInvite } from '../src/invites.js'
import { openDatabase } from './local.js'

const email = process.argv[2]
if (!email?.includes('@')) {
  console.error('Use: npm run invite -- someone@example.com')
  process.exit(1)
}
const { pool, appUrl } = await openDatabase()
const token = await createInvite(pool, email)
console.log(`Send this link to ${email}. It works once, for 14 days:\n${new URL(appUrl).origin}/sign-up?invite=${token}`)
await pool.end()
