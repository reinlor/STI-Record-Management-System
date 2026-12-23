function getPositiveIntEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const DEFAULT_MAX_BACKUP_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_BACKUP_DOCS = 25000;
const getMaxBackupBytes = () => getPositiveIntEnv("RESTORE_MAX_BYTES", DEFAULT_MAX_BACKUP_BYTES);
const getMaxBackupDocs = () => getPositiveIntEnv("RESTORE_MAX_DOCS", DEFAULT_MAX_BACKUP_DOCS);

module.exports = { DEFAULT_MAX_BACKUP_BYTES, DEFAULT_MAX_BACKUP_DOCS, getMaxBackupBytes, getMaxBackupDocs };
