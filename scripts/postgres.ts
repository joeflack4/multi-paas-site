// The Postgres that `npm run dev` and the tests start by themselves.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'

export function freePort(from = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', () => (from && from < 65535 ? resolve(freePort(from + 1)) : reject(new Error('No free port'))))
    server.listen(from, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : from))
    })
  })
}

/** A Postgres that is still running on this folder, or null after clearing a stale lock file */
export function findRunning(directory: string) {
  const file = `${directory}/postmaster.pid`
  if (!existsSync(file)) return null
  const lines = readFileSync(file, 'utf8').split('\n')
  try {
    const command = execFileSync('ps', ['-p', String(Number(lines[0])), '-o', 'command='], { encoding: 'utf8' })
    if (command.includes('postgres')) return { pid: Number(lines[0]), port: Number(lines[3]) }
  } catch {
    // No process with that number
  }
  rmSync(file)
  return null
}

export async function startPostgres(directory: string, password: string, port: number) {
  const postgres = new EmbeddedPostgres({
    databaseDir: directory,
    port,
    user: 'postgres',
    password,
    persistent: true,
    initdbFlags: ['--encoding=UTF8'],
    // No socket file: only this computer, over TCP
    postgresFlags: ['-c', 'unix_socket_directories=', '-c', 'listen_addresses=127.0.0.1'],
    onLog: () => {},
    onError: () => {},
  })
  if (!existsSync(`${directory}/PG_VERSION`)) {
    // Left over from a first start that didn't finish
    rmSync(directory, { recursive: true, force: true })
    await postgres.initialise()
  }
  await postgres.start().catch(() => {
    throw new Error(`Postgres didn't start on port ${port} (data in ${directory})`)
  })
  return postgres
}
