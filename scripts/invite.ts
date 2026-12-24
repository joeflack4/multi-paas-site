import { createInvite } from '../src/invites.js'
import { openDatabase } from './local.js'

const email = process.argv[2]
if (!email?.includes('@')) {
  console.error('Use: npm run invite -- someone@example.com')
  process.exit(1)
}
const { pool, appUrl } = await openDatabase()
const token = await createInvite(pool, email)
const page = `${new URL(appUrl).origin}/sign-up`
// After the #, so that the token is in no server log
console.log(`Send this link to ${email}. It works once, for 14 days:\n${page}#invite=${token}`)
console.log(`\nIf the link doesn't fill in the form, this is the code to paste at ${page}:\n${token}`)
await pool.end()
