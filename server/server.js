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

const port = Number(process.env.PORT) || 5000;
const host = process.env.HOST || "0.0.0.0";

const server = app.listen(port, host, () => {
  console.log(`Server listening on ${host}:${port}`);
});

function scheduleNextBackup(schedule, now) {
  const next = new Date(now);
  if (schedule === "3hours") next.setHours(next.getHours() + 3);
  else if (schedule === "12hours") next.setHours(next.getHours() + 12);
  else if (schedule === "daily") next.setDate(next.getDate() + 1);
  else if (schedule === "weekly") next.setDate(next.getDate() + 7);
  else return null;
  return next;
}

cron.schedule("* * * * *", async () => {
  try {
    const scheduleSnapshot = await withFirestoreRetry((db) =>
      db.collection("backupSettings").doc("schedule").get()
    );
    if (!scheduleSnapshot.exists) return;

    const { schedule, nextBackup } = scheduleSnapshot.data() || {};
    const now = new Date();
    if (!schedule || schedule === "none" || (nextBackup && now < new Date(nextBackup))) return;

    const { runBackup } = require("./firestore/backup/controller/backupController");
    const result = await runBackup({ schedule, nextBackup: scheduleNextBackup(schedule, now) });
    if (!result.success) console.error("Scheduled backup failed:", result.error);
  } catch (error) {
    console.error("Scheduled backup error:", error.message);
  }
});

cron.schedule("0 0 * * *", async () => {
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
          let batch = db.batch();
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
            catch (error) { summary.failed += count; console.error(`Cleanup batch failed (${collectionName}):`, error.message); }
          }
        }
      }
      console.log("Pending slip cleanup summary:", summary);
    });
  } catch (error) {
    console.error("Pending slip cleanup error:", error.message);
  }
});

function shutdown(signal) {
  console.log(`${signal} received; closing server.`);
  server.close(() => process.exit(0));
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (error) => {
  console.error("Unhandled promise rejection:", error);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error);
  shutdown("uncaughtException");
});

module.exports = server;
