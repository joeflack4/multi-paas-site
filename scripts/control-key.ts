// Makes the key pair that signs what the site sends to MultiPaaS Control. The private half never leaves this computer
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { DATA } from './local.js'

const file = `${DATA}/control-key`
mkdirSync(DATA, { recursive: true })
const made = !existsSync(file)
if (made) {
  const { privateKey } = generateKeyPairSync('ed25519')
  // wx: never over a key that is there
  writeFileSync(file, privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), { mode: 0o600, flag: 'wx' })
}
const key = createPrivateKey({ key: Buffer.from(readFileSync(file, 'utf8'), 'base64'), format: 'der', type: 'pkcs8' })
const publicHalf = createPublicKey(key).export({ format: 'jwk' }).x!
const kid = `site-${createHash('sha256').update(publicHalf).digest('hex').slice(0, 8)}`

console.log(made ? 'Made a new key pair.' : "There is a key already, and it wasn't changed.")
console.log(`\nFor Control:\n  public key: ${publicHalf}\n  kid: ${kid}`)
console.log(`\nThe private half is in ${file}. For the site, put its contents in CONTROL_SIGNING_KEY,`)
console.log('set CONTROL_KEY_ID to the kid above, and CONTROL_URL to the address of Control.')
