const MAX_SLEEP_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
let backupTimer = null;
let dbProvider = () => require("./firebase").admin.firestore();
let runBackup = (...args) => require("./firestore/backup/controller/backupController").runBackup(...args);
let logger = console;

function nextBackupDate(schedule, now = new Date()) {
  const next = new Date(now);
  if (schedule === "3hours") next.setHours(next.getHours() + 3);
  else if (schedule === "12hours") next.setHours(next.getHours() + 12);
  else if (schedule === "daily") next.setDate(next.getDate() + 1);
  else if (schedule === "weekly") next.setDate(next.getDate() + 7);
  else return null;
  return next;
}

function clearBackupTimer() {
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = null;
}

function codeOf(error) {
  return error?.code === 8 || error?.code === "8" || error?.code === "RESOURCE_EXHAUSTED" || error?.code === "8/RESOURCE_EXHAUSTED";
}

function armFor(nextBackup, schedule, updatedAt) {
  const target = new Date(nextBackup).getTime();
  if (!Number.isFinite(target)) {
    logger.warn("Backup schedule has no valid nextBackup; waiting for an explicit schedule update.");
    return;
  }
  const remaining = target - Date.now();
  const delay = Math.min(Math.max(0, remaining), MAX_SLEEP_MS);
  backupTimer = setTimeout(async () => {
    backupTimer = null;
    if (Date.now() < target) {
      armFor(nextBackup, schedule, updatedAt);
      return;
    }
    try {
      const following = nextBackupDate(schedule, new Date());
      const result = await runBackup({ schedule, nextBackup: following, updatedAt, currentNextBackup: nextBackup });
      if (codeOf({ code: result?.errorCode }) || result?.code === 8) throw Object.assign(new Error(result.error || "Scheduled backup failed"), { code: result?.errorCode || 8 });
      if (result?.skipped) {
        backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, 5 * 60 * 1000);
        return;
      }
      if (!result?.success && !result?.skipped) {
        logger.error("Scheduled backup failed:", result?.error || "unknown error");
        const quota = result?.errorCode === 8 || result?.errorCode === "8" || result?.errorCode === "RESOURCE_EXHAUSTED";
        backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, quota ? 60 * 60 * 1000 : RETRY_DELAY_MS);
      } else await rescheduleBackup();
    } catch (error) {
      if (codeOf(error)) {
        logger.error("Firestore quota exhausted (RESOURCE_EXHAUSTED); pausing scheduled backup retries for one hour.");
        backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, 60 * 60 * 1000);
      } else {
        logger.error("Scheduled backup error:", error.message);
        backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, RETRY_DELAY_MS);
      }
    }
  }, delay);
}

async function rescheduleBackup() {
  if (process.env.ENABLE_CRON !== "true") return;
  clearBackupTimer();
  try {
    const snapshot = await dbProvider().collection("backupSettings").doc("schedule").get();
    if (!snapshot.exists) {
      logger.warn("Backup schedule is missing; waiting for an explicit schedule update.");
      return;
    }
    const { schedule, nextBackup, updatedAt: currentUpdatedAt } = snapshot.data() || {};
    if (schedule === "none") return;
    if (!nextBackupDate(schedule)) {
      logger.warn("Backup schedule is invalid; waiting for an explicit schedule update.");
      return;
    }
    if (!nextBackup || !Number.isFinite(new Date(nextBackup).getTime())) {
      logger.warn("Backup schedule has no valid nextBackup; waiting for an explicit schedule update.");
      return;
    }
    armFor(nextBackup, schedule, currentUpdatedAt);
  } catch (error) {
    if (codeOf(error)) {
      logger.error("Firestore quota exhausted (RESOURCE_EXHAUSTED); scheduled backup retries are paused for one hour.");
      backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, 60 * 60 * 1000);
    } else {
      logger.error("Unable to load backup schedule:", error.message);
      backupTimer = setTimeout(() => { backupTimer = null; void rescheduleBackup(); }, RETRY_DELAY_MS);
    }
  }
}

function initializeBackupScheduler() {
  return rescheduleBackup();
}

function stopBackupScheduler() { clearBackupTimer(); }

function configureForTests(options = {}) {
  stopBackupScheduler();
  if (options.dbProvider) dbProvider = options.dbProvider;
  if (options.runBackup) runBackup = options.runBackup;
  if (options.logger) logger = options.logger;
}

module.exports = { initializeBackupScheduler, rescheduleBackup, stopBackupScheduler, nextBackupDate, MAX_SLEEP_MS, RETRY_DELAY_MS, configureForTests };
