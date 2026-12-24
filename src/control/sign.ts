import { createHash, randomBytes, sign, type KeyObject } from 'node:crypto'

export interface Signer {
  key: KeyObject
  keyId: string
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** The pass for one request to Control. `path` includes the query, and `body` is exactly what is sent */
export function signPass(
  { key, keyId }: Signer,
  request: { method: 'GET' | 'POST'; path: string; body: string; use: 'request' | 'state' },
  now = Math.floor(Date.now() / 1000),
) {
  const claims = {
    iss: 'multipaas-site',
    aud: 'multipaas-control',
    iat: now,
    exp: now + 55,
    jti: randomBytes(16).toString('hex'),
    use: request.use,
    method: request.method,
    path: request.path,
    body_sha256: createHash('sha256').update(request.body).digest('hex'),
  }
  const start = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: keyId })}.${b64(claims)}`
  return `${start}.${sign(null, Buffer.from(start), key).toString('base64url')}`
}
