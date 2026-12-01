function normalizeCell(value) {
  if (value == null) return ''
  if (typeof value?.toDate === 'function') return value.toDate().toISOString()
  if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value)
  return value
}

function quoteCell(value) {
  const normalized = normalizeCell(value)
  const text = String(normalized)
  const safeText = typeof normalized === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(text)
    ? `'${text}`
    : text
  return `"${safeText.replaceAll('"', '""')}"`
}

export function serializeCsv(rows) {
  if (!rows.length) throw new Error('There is no data to export.')

  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  return [
    columns.map(quoteCell).join(','),
    ...rows.map((row) => columns.map((key) => quoteCell(row[key])).join(',')),
  ].join('\r\n')
}
