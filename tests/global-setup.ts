import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { freePort, startPostgres } from '../scripts/postgres.js'

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string
  }
}

export default async function setup(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), 'multipaas-test-'))
  const port = await freePort()
  const postgres = await startPostgres(join(directory, 'data'), 'test', port)
  project.provide('postgres', `postgres://postgres:test@127.0.0.1:${port}`)
  return async () => {
    await postgres.stop()
    await rm(directory, { recursive: true, force: true })
  }
}
