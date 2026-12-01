import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { expiredBackupFiles, RETENTION_DAYS } = require('../functions/backup-retention.cjs')

test('backup retention expires only objects older than the configured window', () => {
  const now = Date.parse('2026-12-01T00:00:00.000Z')
  const files = [
    { name: 'old', metadata: { timeCreated: new Date(now - (RETENTION_DAYS + 1) * 86_400_000).toISOString() } },
    { name: 'boundary', metadata: { timeCreated: new Date(now - RETENTION_DAYS * 86_400_000).toISOString() } },
    { name: 'recent', metadata: { timeCreated: new Date(now - 1_000).toISOString() } },
    { name: 'unknown', metadata: {} },
  ]

  assert.deepEqual(expiredBackupFiles(files, now).map((file) => file.name), ['old'])
})
