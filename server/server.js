// Copyright 2026 Rehneil Lor, Jordan Colinco, Dionne De Pedro, Sean Tugna
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

require("dotenv").config();

const cron = require("node-cron");
const { admin } = require("./firebase");
const app = require("./index");
const { withFirestoreRetry } = require("./middleware/firestore");
const backupScheduler = require("./backupScheduler");

const port = Number(process.env.PORT) || 5000;
const host = process.env.HOST || "0.0.0.0";
const cronEnabled = process.env.ENABLE_CRON === "true";

const server = app.listen(port, host, () => console.log(`Server listening on ${host}:${port}`));
const cronJobs = [];

async function runScheduledCleanup() {
  try {
    const { Timestamp } = admin.firestore;
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    await withFirestoreRetry(async (db) => {
      const summary = { processed: 0, failed: 0 };
      for (const collectionName of ["absentSlips", "incidentReport"]) {
        const collection = db.collection(collectionName);
        let cursor = null;
        while (true) {
          let query = collection.where("status", "==", "Pending").orderBy("__name__").limit(400);
          if (cursor) query = query.startAfter(cursor);
          const snapshot = await query.get();
          if (snapshot.empty) break;
          cursor = snapshot.docs[snapshot.docs.length - 1];
          const batch = db.batch();
          let count = 0;
          for (const document of snapshot.docs) {
            const value = document.data().timeCreated;
            const createdAt = value?.toDate?.() || new Date(value?._seconds * 1000 || value);
            if (!Number.isNaN(createdAt.getTime()) && createdAt <= cutoff) {
              batch.update(document.ref, { status: "Inactive", processedDate: Timestamp.fromDate(new Date()) });
              count++;
            }
          }
          if (count) {
            try { await batch.commit(); summary.processed += count; }
            catch (error) {
              if (error?.code === 8 || error?.code === "8" || error?.code === "RESOURCE_EXHAUSTED") throw error;
              summary.failed += count;
              console.error(`Cleanup batch failed (${collectionName}):`, error.message);
            }
          }
        }
      }
      console.log("Pending slip cleanup summary:", summary);
    });
  } catch (error) {
    if (error?.code === 8 || error?.code === "8" || error?.code === "RESOURCE_EXHAUSTED") {
      console.error("Firestore quota exhausted (RESOURCE_EXHAUSTED); cleanup will pause until the next daily run.");
    } else console.error("Pending slip cleanup error:", error.message);
  }
}

if (cronEnabled) {
  void backupScheduler.initializeBackupScheduler();
  cronJobs.push(cron.schedule("0 0 * * *", runScheduledCleanup));
} else {
  console.log("Background backup scheduling and cleanup are disabled (ENABLE_CRON is not true).");
}

function shutdown(signal) {
  console.log(`${signal} received; closing server.`);
  backupScheduler.stopBackupScheduler();
  cronJobs.forEach((job) => job.stop?.());
  server.close(() => process.exit(0));
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (error) => console.error("Unhandled promise rejection:", error));
process.on("uncaughtException", (error) => { console.error("Uncaught exception:", error); shutdown("uncaughtException"); });

module.exports = server;
module.exports.runScheduledCleanup = runScheduledCleanup;
