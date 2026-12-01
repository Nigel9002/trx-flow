import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findPossiblePaymentDuplicates } from '../src/services/payment-duplicates.js'

const existing = [
  { id: 'same-reference', accountId: 'account-1', referenceNumber: ' INV-42 ', amount: 20, currency: 'USD', date: '2026-12-01' },
  { id: 'same-details', accountId: 'account-1', referenceNumber: 'OTHER', amount: 20.001, currency: 'USD', date: '2026-12-01' },
  { id: 'other-account', accountId: 'account-2', referenceNumber: 'INV-42', amount: 20, currency: 'USD', date: '2026-12-01' },
  { id: 'archived', accountId: 'account-1', referenceNumber: 'INV-42', amount: 20, currency: 'USD', date: '2026-12-01', archivedAt: '2026-12-01' },
]

test('duplicate detection matches account/reference or exact dated amount and ignores archived records', () => {
  const duplicates = findPossiblePaymentDuplicates({
    accountId: 'account-1',
    referenceNumber: 'inv-42',
    amount: '20',
    currency: 'USD',
    date: '2026-12-01',
  }, existing)

  assert.deepEqual(duplicates.map((record) => record.id), ['same-reference', 'same-details'])
})

test('duplicate detection does not treat an empty reference or undated amount as a match', () => {
  const duplicates = findPossiblePaymentDuplicates({
    accountId: 'account-1',
    referenceNumber: '',
    amount: 20,
    currency: 'USD',
  }, existing)

  assert.deepEqual(duplicates, [])
})
