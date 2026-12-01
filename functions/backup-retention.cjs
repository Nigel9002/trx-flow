const RETENTION_DAYS = 30

function expiredBackupFiles(files, now = Date.now()) {
  const cutoff = now - RETENTION_DAYS * 24 * 60 * 60 * 1000
  return files.filter((file) => {
    const createdAt = Date.parse(file.metadata?.timeCreated || '')
    return Number.isFinite(createdAt) && createdAt < cutoff
  })
}

module.exports = { expiredBackupFiles, RETENTION_DAYS }
