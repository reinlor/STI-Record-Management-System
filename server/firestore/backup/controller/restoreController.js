const admin = require("firebase-admin");
const { google } = require("googleapis");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = admin.firestore();
const { getTokenPath } = require("./tokenPath");

const {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI,
} = process.env;

const TOKEN_PATH = getTokenPath();
const TMP_DIR = path.join(__dirname, "../../../tmp");

const { DEFAULT_MAX_BACKUP_BYTES: DEFAULT_MAX_RESTORE_BYTES, DEFAULT_MAX_BACKUP_DOCS: DEFAULT_MAX_RESTORE_DOCS, getMaxBackupBytes, getMaxBackupDocs } = require("../backupLimits");
const BATCH_LIMIT = 400;

// Explicitly excludes "backupSettings" and any unknown collection names.
const ALLOWED_RESTORE_COLLECTIONS = new Set([
  "absentSlips",
  "assessmentExams",
  "assessmentReports",
  "assessmentVersionHistory",
  "auditLog",
  "backupLogs",
  "backupSettings",
  "backups",
  "batchSchedules",
  "chartData",
  "content",
  "counselings",
  "incidentReport",
  "notification",
  "referralForm",
  "studentCases",
  "students",
  "surveyResponses",
  "teachers",
  "uploads",
  "users",
]);

const getMaxRestoreBytes = getMaxBackupBytes;
const getMaxRestoreDocs = getMaxBackupDocs;

class RestoreValidationError extends Error {
  constructor(message, statusCode = 400, code = "RESTORE_VALIDATION_ERROR") {
    super(message);
    this.name = "RestoreValidationError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidDocId(id) {
  if (typeof id !== "string" || id.length === 0) return false;
  if (id === "." || id === "..") return false;
  if (id.includes("/")) return false;
  if (/^__.*__$/.test(id)) return false;
  if (Buffer.byteLength(id, "utf8") > 1500) return false;
  return true;
}

function validateRestorePayload(backupData, maxDocs = getMaxRestoreDocs()) {
  if (!isPlainObject(backupData)) {
    throw new RestoreValidationError("Invalid backup payload format.", 400, "RESTORE_INVALID_PAYLOAD");
  }

  const operations = [];
  for (const collectionName of Object.keys(backupData)) {
    if (!ALLOWED_RESTORE_COLLECTIONS.has(collectionName)) {
      throw new RestoreValidationError(
        "Backup contains a disallowed collection.",
        400,
        "RESTORE_DISALLOWED_COLLECTION"
      );
    }

    const docs = backupData[collectionName];
    if (!Array.isArray(docs)) {
      throw new RestoreValidationError(
        "Invalid collection format in backup.",
        400,
        "RESTORE_INVALID_COLLECTION"
      );
    }

    if (collectionName === "backupSettings") continue;

    for (const doc of docs) {
      if (!isPlainObject(doc)) {
        throw new RestoreValidationError(
          "Invalid document entry in backup.",
          400,
          "RESTORE_INVALID_DOCUMENT"
        );
      }
      if (!isValidDocId(doc.id)) {
        throw new RestoreValidationError(
          "Invalid document ID in backup.",
          400,
          "RESTORE_INVALID_DOC_ID"
        );
      }
      if (!isPlainObject(doc.data)) {
        throw new RestoreValidationError(
          "Invalid document data shape in backup.",
          400,
          "RESTORE_INVALID_DOC_DATA"
        );
      }
      operations.push({ collectionName, id: doc.id, data: doc.data });
      if (operations.length > maxDocs) {
        throw new RestoreValidationError(
          "Backup exceeds the maximum allowed document count.",
          413,
          "RESTORE_TOO_MANY_DOCS"
        );
      }
    }
  }

  return operations;
}

function getRequestId(req, res) {
  if (req?.requestId) return req.requestId;
  const generated = crypto.randomUUID();
  if (req) req.requestId = generated;
  if (typeof res?.setHeader === "function") {
    res.setHeader("X-Request-Id", generated);
  }
  return generated;
}

function sendSanitizedError(req, res, err, label, genericMessage) {
  const requestId = getRequestId(req, res);
  const isValidation = err instanceof RestoreValidationError;
  const status = isValidation ? err.statusCode : 500;

  if (!isValidation) {
    console.error(`${label}:`, {
      name: err?.name,
      code: err?.code,
      requestId,
    });
  }

  return res.status(status).json({
    error: isValidation ? err.message : genericMessage,
    status,
    requestId,
  });
}

if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const oauth2Client = new google.auth.OAuth2(
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI
);

if (fs.existsSync(TOKEN_PATH)) {
  const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
  oauth2Client.setCredentials(tokens);
  console.log("✅ OAuth tokens loaded for restore");
} else {
  console.log("⚠️ No tokens found. Visit /backup/auth to authorize first.");
}

const drive = google.drive({ version: "v3", auth: oauth2Client });

async function downloadDriveFileToPath(fileId, destPath, maxBytes = getMaxRestoreBytes()) {
  const res = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "stream" }
  );

  const declaredLength = Number(res.headers?.["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    res.data?.destroy?.();
    throw new RestoreValidationError(
      "Backup file exceeds the maximum allowed size.",
      413,
      "RESTORE_FILE_TOO_LARGE"
    );
  }

  const dest = fs.createWriteStream(destPath);

  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      res.data?.unpipe?.(dest);
      res.data?.destroy?.();
      if (!dest.destroyed && !dest.closed) {
        dest.once("close", () => reject(err));
        dest.destroy();
      } else {
        reject(err);
      }
    };

    res.data.on("data", (chunk) => {
      totalBytes += Buffer.byteLength(chunk);
      if (totalBytes > maxBytes) {
        fail(
          new RestoreValidationError(
            "Backup file exceeds the maximum allowed size.",
            413,
            "RESTORE_FILE_TOO_LARGE"
          )
        );
      }
    });

    res.data.on("error", fail);
    dest.on("error", fail);
    dest.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve(destPath);
    });

    res.data.pipe(dest);
  });
}

exports.restoreBackup = async (req, res) => {
  let tempFilePath = null;
  try {
    console.log("🟡 Starting Firestore restore from Google Drive...");

    const latestSnap = await db
      .collection("backups")
      .where("status", "==", "active")
      .orderBy("createdAt", "desc")
      .limit(1)
      .get();

    if (latestSnap.empty) {
      return res.status(404).json({ error: "No active backup found." });
    }

    const latestDoc = latestSnap.docs[0];
    const { fileId, fileName } = latestDoc.data();

    if (!fileId) {
      return res.status(400).json({ error: "Backup fileId missing in record." });
    }

    const maxBytes = getMaxRestoreBytes();
    const maxDocs = getMaxRestoreDocs();
    tempFilePath = path.join(TMP_DIR, `restore-${crypto.randomUUID()}.json`);
    console.log("⬇️ Downloading backup file...");

    await downloadDriveFileToPath(fileId, tempFilePath, maxBytes);

    const fileStats = fs.statSync(tempFilePath);
    if (fileStats.size > maxBytes) {
      throw new RestoreValidationError(
        "Backup file exceeds the maximum allowed size.",
        413,
        "RESTORE_FILE_TOO_LARGE"
      );
    }

    const content = fs.readFileSync(tempFilePath, "utf8");
    let backupData;
    try {
      backupData = JSON.parse(content);
    } catch (_err) {
      throw new RestoreValidationError("Invalid JSON backup file.", 400, "RESTORE_INVALID_JSON");
    }

    // Validate entire payload before performing any Firestore writes.
    const operations = validateRestorePayload(backupData, maxDocs);
    const skippedLegacySettings = Array.isArray(backupData.backupSettings) ? backupData.backupSettings.length : 0;
    if (skippedLegacySettings) console.warn("Skipped legacy backupSettings artifacts during restore", { count: skippedLegacySettings });

    let skippedRoleOverwrites = 0;

    // Commit sequentially in bounded chunks (<= BATCH_LIMIT writes per batch).
    for (let i = 0; i < operations.length; i += BATCH_LIMIT) {
      const chunk = operations.slice(i, i + BATCH_LIMIT);
      await db.runTransaction(async (tx) => {
        const writes = [];
        for (const op of chunk) {
          const docRef = db.collection(op.collectionName).doc(op.id);
          const live = op.collectionName === "users" ? await tx.get(docRef) : null;
          let data = op.data;
          if (live?.exists && Object.prototype.hasOwnProperty.call(live.data() || {}, "role")) {
            data = { ...data, role: live.data().role };
            skippedRoleOverwrites += 1;
          }
          writes.push([docRef, data]);
        }
        for (const [ref, data] of writes) tx.set(ref, data);
      });
    }

    await db.collection("backupLogs").add({
      time: admin.firestore.FieldValue.serverTimestamp(),
      status: "restored",
      backupId: latestDoc.id,
      fileId,
      fileName,
    });

    console.log("✅ Firestore restore completed successfully!");
    return res.status(200).json({
      message: "Restore completed successfully.",
      backupId: latestDoc.id,
      fileName,
      restoredDocs: operations.length,
      skippedRoleOverwrites,
      note: "Newly created users without an enabled Auth account cannot sign in. Restore does not recreate deleted Auth identities.",
    });
  } catch (err) {
    return sendSanitizedError(req, res, err, "Restore failed", "Restore failed.");
  } finally {
    if (tempFilePath) {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch (cleanupErr) {
        console.error("Failed to remove temporary restore file:", {
          name: cleanupErr?.name,
          code: cleanupErr?.code,
        });
      }
    }
  }
};

exports.getAvailableBackups = async (req, res) => {
  try {
    const snapshot = await db.collection("backups").orderBy("createdAt", "desc").get();
    const backups = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    return res.status(200).json({ backups });
  } catch (err) {
    return sendSanitizedError(req, res, err, "getAvailableBackups error", "Failed to fetch backups.");
  }
};

exports.getBackupData = async (req, res) => {
  try {
    const { backupId } = req.params;
    const doc = await db.collection("backups").doc(backupId).get();
    if (!doc.exists) return res.status(404).json({ error: "Backup not found" });
    return res.status(200).json({ id: doc.id, ...doc.data() });
  } catch (err) {
    return sendSanitizedError(req, res, err, "getBackupData error", "Failed to fetch backup details.");
  }
};

exports.ALLOWED_RESTORE_COLLECTIONS = ALLOWED_RESTORE_COLLECTIONS;
exports.BATCH_LIMIT = BATCH_LIMIT;
exports.DEFAULT_MAX_RESTORE_BYTES = DEFAULT_MAX_RESTORE_BYTES;
exports.DEFAULT_MAX_RESTORE_DOCS = DEFAULT_MAX_RESTORE_DOCS;
exports.validateRestorePayload = validateRestorePayload;
exports.getMaxRestoreBytes = getMaxRestoreBytes;
exports.getMaxRestoreDocs = getMaxRestoreDocs;
