import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { createControlLink } from './control/link.js'
import { createPool, migrate } from './db.js'
import { createPayments } from './payments/index.js'

/** Starts the site, and returns how to stop it */
export async function start(env: Record<string, string | undefined>) {
  const config = loadConfig(env)
  const pool = createPool(config.databaseUrl)
  await migrate(pool)
  const link = createControlLink(pool, config)
  const app = createApp({ config, pool, payments: createPayments(config, pool), link })
  const server = serve({
    fetch: app.fetch,
    port: config.port,
    hostname: '0.0.0.0',
    // A request that is sent slowly is ended, not held open
    serverOptions: { headersTimeout: 10_000, requestTimeout: 15_000, connectionsCheckingInterval: 1000 },
  })
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject))

  link.start()

  let stopping: Promise<void> | undefined
  const stop = () =>
    (stopping ??= new Promise<void>((resolve) => {
      // Let requests finish, but not for ever
      const force = setTimeout(() => 'closeAllConnections' in server && server.closeAllConnections(), 8000)
      server.close(() => {
        clearTimeout(force)
        resolve()
      })
      if ('closeIdleConnections' in server) server.closeIdleConnections()
    })
      .then(() => link.stop())
      .then(() => pool.end()))
  return { config, stop }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { config, stop } = await start(process.env)
  console.log(JSON.stringify({ listening: config.port, payments: config.payments }))
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => void stop().then(() => process.exit(0)))
  }
}
