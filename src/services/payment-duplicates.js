function normalizedReference(value) {
  return String(value || '').trim().toLocaleLowerCase()
}

function amountInMinorUnits(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount * 100) : null
}

export function findPossiblePaymentDuplicates(candidate, records) {
  const reference = normalizedReference(candidate.referenceNumber)
  const amount = amountInMinorUnits(candidate.amount)

  return records.filter((record) => {
    if (record.archivedAt || record.id === candidate.id) return false
    if (candidate.accountId && record.accountId !== candidate.accountId) return false

    const sameReference = reference && normalizedReference(record.referenceNumber) === reference
    const samePaymentDetails = candidate.date
      && record.date === candidate.date
      && amount !== null
      && amountInMinorUnits(record.amount) === amount
      && String(record.currency || '').toUpperCase() === String(candidate.currency || '').toUpperCase()

    return Boolean(sameReference || samePaymentDetails)
  })
}
