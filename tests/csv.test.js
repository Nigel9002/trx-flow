import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serializeCsv } from '../src/services/csv.js'

test('CSV export neutralizes formula-like strings without changing numeric values', () => {
  const csv = serializeCsv([{
    reference: '=1+1',
    note: ' \t@SUM(A1:A2)',
    amount: -12,
    description: 'A, "quoted" value',
  }])

  assert.equal(
    csv,
    '"reference","note","amount","description"\r\n"\'=1+1","\' \t@SUM(A1:A2)","-12","A, ""quoted"" value"',
  )
})

test('CSV export rejects empty reports', () => {
  assert.throws(() => serializeCsv([]), /There is no data to export/)
})
