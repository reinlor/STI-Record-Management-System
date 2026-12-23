const admin = require("firebase-admin");
const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const db = admin.firestore();
const { getMaxBackupBytes, getMaxBackupDocs } = require("../backupLimits");
const { getTokenPath } = require("./tokenPath");

const {
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI,
    GOOGLE_DRIVE_FOLDER_ID,
} = process.env;

const TOKEN_PATH = getTokenPath();
const TMP_DIR = path.join(__dirname, "../../../tmp");
const LOCK_REF = db.collection("backupSettings").doc("lock");
const LEASE_MS = 60 * 60 * 1000;

if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const oauth2Client = new google.auth.OAuth2(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI
);

if (fs.existsSync(TOKEN_PATH)) {
    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    oauth2Client.setCredentials(tokens);
    console.log("✅ OAuth tokens loaded from file");
} else {
    console.log("⚠️ No tokens found. Visit /backup/auth to authorize first.");
}

const drive = google.drive({ version: "v3", auth: oauth2Client });

exports.authGoogle = async (req, res) => {
    const authUrl = oauth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: [
            "https://www.googleapis.com/auth/drive.file",
            "https://www.googleapis.com/auth/drive.metadata",
        ],
    });


    console.log("🔗 Generated Google Auth URL:", authUrl);
    res.redirect(authUrl);
};


exports.oauth2callback = async (req, res) => {
    const code = req.query.code;
    if (!code) return res.status(400).send("Missing authorization code");

    try {
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);
        fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
        console.log("✅ Tokens saved to", TOKEN_PATH);
        res.send("Authorization successful! You can now close this tab.");
    } catch (err) {
        console.error("OAuth callback error:", err);
        res.status(500).send("OAuth error: " + err.message);
    }
};

exports.runBackup = async (scheduleInfo = null) => {
    const ownerId = require("crypto").randomUUID();
    const now = Date.now();
    const acquired = await db.runTransaction(async (tx) => {
        const lock = await tx.get(LOCK_REF);
        if (lock.exists && lock.data().status === "in-progress" && new Date(lock.data().leaseUntil).getTime() > now) return false;
        tx.set(LOCK_REF, { status: "in-progress", ownerId, startedAt: new Date(now).toISOString(), leaseUntil: new Date(now + LEASE_MS).toISOString() });
        return true;
    });
    if (!acquired) return { success: false, skipped: true, error: "Backup already in progress" };
    let tempPath;
    let output;
    let streamClosed = Promise.resolve();
    try {
        console.log("🟢 Starting Google Drive backup...");

        const collections = await db.listCollections();
        const now = new Date();
        const safeIso = now.toISOString().replace(/[:]/g, "-");
        const fileName = `backup-${safeIso}.json`;
        tempPath = path.join(TMP_DIR, `${fileName}.${ownerId}.partial`);
        output = fs.createWriteStream(tempPath, { encoding: "utf8" });
        streamClosed = new Promise((resolve) => output.once("close", resolve));
        let streamError;
        const streamErrorPromise = new Promise((_, reject) => output.on("error", (error) => { streamError = error; reject(error); }));
        streamErrorPromise.catch(() => {});
        const awaitHealthy = (promise) => Promise.race([promise, streamErrorPromise]);
        const maxBytes = getMaxBackupBytes();
        const maxDocs = getMaxBackupDocs();
        let bytesWritten = 0;
        let docCount = 0;
        const write = async (chunk) => {
            const nextBytes = bytesWritten + Buffer.byteLength(chunk, "utf8");
            if (nextBytes > maxBytes) throw Object.assign(new Error("Backup exceeds the maximum allowed byte count"), { code: "BACKUP_TOO_LARGE" });
            bytesWritten = nextBytes;
            await awaitHealthy(new Promise((resolve, reject) => {
                if (output.write(chunk)) resolve();
                else { output.once("drain", resolve); output.once("error", reject); }
            }));
        };
        await write("{");
        let collectionCount = 0;
        for (const collection of collections) {
            if (collection.id === "backupSettings") continue;
            await write(`${collectionCount++ ? "," : ""}${JSON.stringify(collection.id)}:[`);
            let cursor = null;
            let first = true;
            while (true) {
                let query = collection.orderBy("__name__").limit(400);
                if (cursor) query = query.startAfter(cursor);
                const snapshot = await awaitHealthy(query.get());
                if (snapshot.empty) break;
                cursor = snapshot.docs[snapshot.docs.length - 1];
                for (const doc of snapshot.docs) {
                    docCount += 1;
                    if (docCount > maxDocs) throw Object.assign(new Error("Backup exceeds the maximum allowed document count"), { code: "BACKUP_TOO_MANY_DOCS" });
                    await write(`${first ? "" : ","}${JSON.stringify({ id: doc.id, data: doc.data() })}`);
                    first = false;
                }
            }
            await write("]");
        }
        await write("}");
        await awaitHealthy(new Promise((resolve, reject) => output.end(resolve).on("error", reject)));
        await streamClosed;
        const finalPath = path.join(TMP_DIR, fileName);
        fs.renameSync(tempPath, finalPath);
        tempPath = finalPath;

        const fileMetadata = {
            name: fileName,
            parents: GOOGLE_DRIVE_FOLDER_ID ? [GOOGLE_DRIVE_FOLDER_ID] : undefined,
        };
        const media = {
            mimeType: "application/json",
            body: fs.createReadStream(tempPath),
        };

        const uploadRes = await drive.files.create({
            resource: fileMetadata,
            media,
            fields: "id, name, webViewLink",
        });

        fs.unlinkSync(tempPath); tempPath = null;

        const backupDocRef = db.collection("backups").doc();
        const existingActive = await db.collection("backups").where("status", "==", "active").get();
        if (!existingActive.empty) {
            const batch = db.batch();
            existingActive.forEach((doc) => batch.update(doc.ref, { status: "expired" }));
            await batch.commit();
        }
        await backupDocRef.set({
            fileId: uploadRes.data.id,
            fileName: uploadRes.data.name,
            driveLink: uploadRes.data.webViewLink,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            status: "active",
        });

        await db.collection("backupLogs").add({
            time: admin.firestore.FieldValue.serverTimestamp(),
            status: "success",
            backupId: backupDocRef.id,
            fileId: uploadRes.data.id,
            fileName: uploadRes.data.name,
        });

        if (scheduleInfo?.nextBackup && scheduleInfo.schedule && scheduleInfo.currentNextBackup) {
            await db.runTransaction(async (tx) => {
                const scheduleRef = db.collection("backupSettings").doc("schedule");
                const scheduleSnap = await tx.get(scheduleRef);
                const live = scheduleSnap.data() || {};
                if (live.schedule !== scheduleInfo.schedule || live.updatedAt !== scheduleInfo.updatedAt || live.nextBackup !== scheduleInfo.currentNextBackup) return;
                tx.set(scheduleRef, { nextBackup: scheduleInfo.nextBackup.toISOString() }, { merge: true });
            });
        }

        console.log("✅ Backup uploaded to Google Drive:", uploadRes.data.webViewLink);
        return { success: true, fileId: uploadRes.data.id, fileName: uploadRes.data.name };
    } catch (error) {
        console.error("❌ Backup failed:", error);
        await db.collection("backupLogs").add({
            time: admin.firestore.FieldValue.serverTimestamp(),
            status: "failed",
            error: error.message,
        });
        return { success: false, error: error.message, errorCode: error.code };
    } finally {
        if (output && !output.writableFinished && !output.destroyed) output.destroy();
        if (output && !output.closed) await streamClosed;
        if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
                await db.runTransaction(async (tx) => {
                    const lock = await tx.get(LOCK_REF);
                    if (lock.exists && lock.data().ownerId === ownerId) tx.delete(LOCK_REF);
                });
                break;
            } catch (releaseError) {
                if (attempt === 3) console.error("Backup lock release failed after retries", { attempts: attempt, code: releaseError.code || "unknown" });
            }
        }
    }
};

exports.backupData = async (req, res) => {
    try {
        const result = await exports.runBackup();
        if (result.success) res.status(200).json(result);
        else res.status(500).json({ error: result.error });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getBackupLogs = async (req, res) => {
    try {
        const snapshot = await db.collection("backupLogs").orderBy("time", "desc").limit(200).get();
        const logs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        res.status(200).json({ logs });
    } catch (err) {
        console.error("getBackupLogs error:", err);
        res.status(500).json({ error: err.message });
    }
};

exports.getBackupSchedule = async (req, res) => {
    try {
        const doc = await db.collection("backupSettings").doc("schedule").get();
        if (!doc.exists) return res.status(200).json({ schedule: "none", nextBackup: null });
        const data = doc.data();
        res.status(200).json({ schedule: data.schedule, nextBackup: data.nextBackup });
    } catch (err) {
        console.error("getBackupSchedule error:", err);
        res.status(500).json({ error: err.message });
    }
};

exports.setBackupSchedule = async (req, res) => {
    try {
        const { schedule } = req.body;
        if (!schedule) return res.status(400).json({ error: "Missing schedule" });
        const now = new Date();
        let nextBackup = null;

        switch (schedule) {
            case "3hours": nextBackup = new Date(now.getTime() + 3 * 60 * 60 * 1000); break;
            case "12hours": nextBackup = new Date(now.getTime() + 12 * 60 * 60 * 1000); break;
            case "daily": nextBackup = new Date(now.getTime() + 24 * 60 * 60 * 1000); break;
            case "weekly": nextBackup = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); break;
            case "none": nextBackup = null; break;
            default: return res.status(400).json({ error: "Invalid schedule" });
        }

        await db.collection("backupSettings").doc("schedule").set(
            { schedule, nextBackup: nextBackup ? nextBackup.toISOString() : null, updatedAt: new Date().toISOString() },
            { merge: true }
        );

        if (process.env.ENABLE_CRON === "true") {
            const { rescheduleBackup } = require("../../../backupScheduler");
            void rescheduleBackup();
        }

        res.status(200).json({ message: "Schedule updated", schedule, nextBackup });
    } catch (err) {
        console.error("setBackupSchedule error:", err);
        res.status(500).json({ error: err.message });
    }
};
