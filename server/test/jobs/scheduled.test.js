const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

test("Google Drive token path uses configured path and defaults to controller-local file", () => {
  const { getTokenPath } = require("../../firestore/backup/controller/tokenPath");
  assert.equal(getTokenPath({ GOOGLE_TOKENS_PATH: "/persistent/tokens.json" }), "/persistent/tokens.json");
  assert.equal(getTokenPath({}), path.resolve(__dirname, "../../firestore/backup/controller/tokens.json"));
});

function loadMocked(requests) {
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (requests[request]) return requests[request];
    return original.call(this, request, parent, isMain);
  };
  try { return require(requests.entry); }
  finally { Module._load = original; }
}

test("backup lock skips active runs, recovers expired leases, streams compatible JSON, and cleans files", async () => {
  const state = { lock: null, schedule: { schedule: "daily", updatedAt: "rev1", nextBackup: "old-deadline" }, scheduleWrites: 0, backupRecords: 0, uploads: 0, replaceLockDuringBackup: false, collections: [{ id: "things", docs: Array.from({ length: 401 }, (_, i) => ({ id: String(i).padStart(3, "0"), data: { n: i } })) }, { id: "backupSettings", docs: [{ id: "lock", data: { ownerId: "secret" } }] }], failUpload: false };
  const lockRef = { path: "backupSettings/lock" };
  const scheduleRef = { path: "backupSettings/schedule" };
  const db = {
    collection(name) { return { doc(id) { const ref = { path: `${name}/${id}` }; if (ref.path === lockRef.path) Object.assign(ref, lockRef); if (ref.path === scheduleRef.path) Object.assign(ref, scheduleRef); return { ...ref, get: async () => ({ exists: Boolean(state.lock), data: () => state.lock }), set: async () => { if (name === "backups") state.backupRecords++; }, update: async () => {} }; }, where() { return this; }, async get() { return { empty: true, forEach() {} }; }, add: async () => ({ id: "log" }) }; },
    async runTransaction(fn) { const tx = { get: async (ref) => ref.path === scheduleRef.path ? ({ exists: true, data: () => state.schedule }) : ({ exists: Boolean(state.lock), data: () => state.lock }), set: (ref, value) => { if (ref.path === lockRef.path) state.lock = value; else { state.scheduleWrites++; state.schedule = { ...state.schedule, ...value }; } }, delete: (ref) => { if (ref.path === lockRef.path) state.lock = null; } }; return fn(tx); },
    async listCollections() { if (state.replaceLockDuringBackup) { state.replaceLockDuringBackup = false; state.lock = { ownerId: "Run B", status: "in-progress", leaseUntil: new Date(Date.now() + 60000).toISOString() }; state.schedule.updatedAt = "rev2"; } return state.collections.map((c) => { let cursor = null; let pageSize = 400; return { id: c.id, orderBy() { return this; }, limit(size) { pageSize = size; return this; }, startAfter(doc) { cursor = doc.id; return this; }, async get() { const start = cursor ? c.docs.findIndex((doc) => doc.id === cursor) + 1 : 0; const page = c.docs.slice(start, start + pageSize); return { empty: !page.length, docs: page.map((d) => ({ id: d.id, data: () => d.data })) }; } }; }); },
  };
  const tmpRoot = path.join(__dirname, "..", "..", "tmp");
  fs.mkdirSync(tmpRoot, { recursive: true });
  const beforeFiles = new Set(fs.readdirSync(tmpRoot));
  const drive = { files: { async create({ media }) { state.uploads++; const chunks = []; await new Promise((resolve, reject) => media.body.on("data", (chunk) => chunks.push(chunk)).on("end", resolve).on("error", reject)); state.json = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (state.failUpload) throw Error("upload failure"); return { data: { id: "drive-id", name: path.basename(media.body.path), webViewLink: "link" } }; } } };
  const admin = { firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => "now" } }) };
  class OAuth2 { setCredentials() {} }
  const controller = loadMocked({ entry: "../../firestore/backup/controller/backupController", "firebase-admin": admin, googleapis: { google: { auth: { OAuth2 }, drive: () => drive } } });
  state.lock = { ownerId: "held", status: "in-progress", leaseUntil: new Date(Date.now() + 60000).toISOString() };
  const nextBackup = new Date("2030-01-01T00:00:00Z");
  assert.equal((await controller.runBackup({ nextBackup, schedule: "daily", updatedAt: "rev1", currentNextBackup: "old-deadline" })).skipped, true);
  assert.equal(state.scheduleWrites, 0);
  state.lock.leaseUntil = new Date(0).toISOString();
  assert.equal((await controller.runBackup({ nextBackup, schedule: "daily", updatedAt: "rev1", currentNextBackup: "old-deadline" })).success, true);
  assert.equal(state.json.things.length, 401);
  assert.deepEqual(state.json.things[0], { id: "000", data: { n: 0 } });
  assert.deepEqual(state.json.things.at(-1), { id: "400", data: { n: 400 } });
  assert.equal(state.lock, null);
  assert.equal(state.scheduleWrites, 1);
  const oldDocLimit = process.env.RESTORE_MAX_DOCS;
  process.env.RESTORE_MAX_DOCS = "10";
  const uploadsBeforeCap = state.uploads;
  const recordsBeforeCap = state.backupRecords;
  assert.equal((await controller.runBackup({ nextBackup, schedule: "daily", updatedAt: "rev1", currentNextBackup: "old-deadline" })).success, false);
  assert.equal(state.uploads, uploadsBeforeCap);
  assert.equal(state.backupRecords, recordsBeforeCap);
  if (oldDocLimit === undefined) delete process.env.RESTORE_MAX_DOCS; else process.env.RESTORE_MAX_DOCS = oldDocLimit;
  state.replaceLockDuringBackup = true;
  const runBNext = new Date("2040-01-01T00:00:00Z");
  assert.equal((await controller.runBackup({ nextBackup: runBNext, schedule: "daily", updatedAt: "rev1", currentNextBackup: "old-deadline" })).success, true);
  assert.equal(state.lock.ownerId, "Run B");
  assert.equal(state.scheduleWrites, 1);
  state.lock = null;
  state.failUpload = true;
  const oldLog = console.log; const oldError = console.error;
  console.log = () => {}; console.error = () => {};
  try { assert.equal((await controller.runBackup({ nextBackup, schedule: "daily", updatedAt: "rev2", currentNextBackup: "old-deadline" })).success, false); }
  finally { console.log = oldLog; console.error = oldError; }
  assert.equal(state.lock, null);
  assert.equal(state.scheduleWrites, 1);
  assert.deepEqual(fs.readdirSync(tmpRoot).filter((name) => !beforeFiles.has(name)), []);
});

test("cleanup paginates over 500 docs, caps commits at 400, counts failures, and continues", async () => {
  const documents = Array.from({ length: 650 }, (_, i) => ({ id: String(i).padStart(4, "0"), status: "Pending", timeCreated: new Date(0) }));
  const state = { pages: 0, batchSizes: [], failFirst: true };
  const collection = (collectionDocs) => ({
    where() { return this; }, orderBy() { return this; }, limit(n) { this.pageSize = n; return this; }, startAfter(cursor) { this.cursor = cursor.id; return this; },
    async get() { state.pages++; const pending = collectionDocs.filter((d) => d.status === "Pending" && (!this.cursor || d.id > this.cursor)); const page = pending.slice(0, this.pageSize); return { empty: !page.length, docs: page.map((d) => ({ id: d.id, ref: d, data: () => d })) }; },
  });
  const db = { collection: (name) => collection(name === "absentSlips" ? documents : []), batch() { const updates = []; return { update(ref) { updates.push(ref); }, async commit() { state.batchSizes.push(updates.length); if (state.failFirst) { state.failFirst = false; throw Error("simulated batch failure"); } updates.forEach((doc) => { doc.status = "Inactive"; }); } }; } };
  const callbacks = [];
  const serverPath = path.resolve(__dirname, "../../server.js");
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "node-cron") return { schedule: (_expression, callback) => { callbacks.push(callback); return { stop() {} }; } };
    if (request === "./firebase") return { admin: { firestore: { Timestamp: { fromDate: (date) => date } } } };
    if (request === "./index") return { listen: () => ({ close() {} }) };
    if (request === "./middleware/firestore") return { withFirestoreRetry: (fn) => fn(db) };
    if (request === "./backupScheduler") return { initializeBackupScheduler: async () => {}, stopBackupScheduler() {} };
    return original.call(this, request, parent, isMain);
  };
  const priorCron = process.env.ENABLE_CRON; process.env.ENABLE_CRON = "true";
  try { delete require.cache[serverPath]; require(serverPath); } finally { Module._load = original; if (priorCron === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = priorCron; }
  const oldLog = console.log; const oldError = console.error; console.log = () => {}; console.error = () => {};
  try { await callbacks[0](); } finally { console.log = oldLog; console.error = oldError; }
  assert.equal(state.pages, 4);
  assert.deepEqual(state.batchSizes, [400, 250]);
  assert.ok(state.batchSizes.every((size) => size <= 400));
  assert.equal(documents.filter((d) => d.status === "Inactive").length, 250);
});

test("cleanup propagates RESOURCE_EXHAUSTED batch failures to Firestore retry handling", async () => {
  let retrySawQuota = false;
  const document = { id: "old", status: "Pending", timeCreated: new Date(0) };
  const db = {
    collection: () => ({ where() { return this; }, orderBy() { return this; }, limit() { return this; }, async get() { return { empty: false, docs: [{ id: document.id, ref: document, data: () => document }] }; } }),
    batch() { return { update() {}, async commit() { throw Object.assign(new Error("quota"), { code: "RESOURCE_EXHAUSTED" }); } }; },
  };
  const serverPath = path.resolve(__dirname, "../../server.js");
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "node-cron") return { schedule: () => ({ stop() {} }) };
    if (request === "./firebase") return { admin: { firestore: { Timestamp: { fromDate: (date) => date } } } };
    if (request === "./index") return { listen: () => ({ close() {} }) };
    if (request === "./middleware/firestore") return { withFirestoreRetry: async (fn) => {
      try { return await fn(db); }
      catch (error) { retrySawQuota = error.code === "RESOURCE_EXHAUSTED"; throw error; }
    } };
    if (request === "./backupScheduler") return { initializeBackupScheduler: async () => {}, stopBackupScheduler() {} };
    return original.call(this, request, parent, isMain);
  };
  const oldEnabled = process.env.ENABLE_CRON; const oldError = console.error;
  process.env.ENABLE_CRON = "false"; console.error = () => {};
  try {
    delete require.cache[serverPath];
    const server = require(serverPath);
    await server.runScheduledCleanup();
    assert.equal(retrySawQuota, true);
  } finally {
    Module._load = original; console.error = oldError;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[serverPath];
  }
});

test("backup scheduler reads schedule once at boot, caps long sleeps, and re-arms on updates", async () => {
  const schedulerPath = path.resolve(__dirname, "../../backupScheduler.js");
  const oldTimeout = global.setTimeout; const oldClear = global.clearTimeout; const oldEnabled = process.env.ENABLE_CRON;
  const timers = []; let reads = 0; let backupCalls = 0;
  global.setTimeout = (callback, delay) => { const timer = { callback, delay, cleared: false }; timers.push(timer); return timer; };
  global.clearTimeout = (timer) => { if (timer) timer.cleared = true; };
  process.env.ENABLE_CRON = "true";
  const scheduler = require(schedulerPath);
  scheduler.configureForTests({
    dbProvider: () => ({ collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: true, data: () => ({ schedule: "weekly", nextBackup: "2030-01-01T00:00:00.000Z" }) }; } }) }) }),
    runBackup: async () => { backupCalls++; return { success: true }; }, logger: { warn() {}, error() {} },
  });
  try {
    await scheduler.initializeBackupScheduler();
    assert.equal(reads, 1);
    assert.ok(timers[0].delay <= 24 * 60 * 60 * 1000);
    await scheduler.rescheduleBackup();
    assert.equal(timers[0].cleared, true);
    assert.equal(reads, 2);
    await timers[1].callback();
    assert.equal(backupCalls, 0); // Timer is a capped sleep chunk until target date.
  } finally {
    scheduler.stopBackupScheduler();
    global.setTimeout = oldTimeout; global.clearTimeout = oldClear;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[schedulerPath];
  }
});

test("backup scheduler stays idle when disabled and backs off one hour on RESOURCE_EXHAUSTED", async () => {
  const schedulerPath = path.resolve(__dirname, "../../backupScheduler.js");
  const oldTimeout = global.setTimeout; const oldClear = global.clearTimeout; const oldEnabled = process.env.ENABLE_CRON;
  const timers = []; let reads = 0; let calls = 0;
  global.setTimeout = (callback, delay) => { const timer = { callback, delay, cleared: false }; timers.push(timer); return timer; };
  global.clearTimeout = (timer) => { if (timer) timer.cleared = true; };
  const scheduler = require(schedulerPath);
  scheduler.configureForTests({ dbProvider: () => ({ collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: true, data: () => ({ schedule: "daily", nextBackup: "2000-01-01T00:00:00.000Z" }) }; } }) }) }), runBackup: async () => { calls++; return { success: false, errorCode: 8, error: "quota" }; }, logger: { warn() {}, error() {} } });
  try {
    delete process.env.ENABLE_CRON;
    await scheduler.initializeBackupScheduler();
    assert.equal(reads, 0);
    process.env.ENABLE_CRON = "true";
    await scheduler.initializeBackupScheduler();
    assert.equal(reads, 1);
    await timers[0].callback();
    assert.equal(calls, 1);
    assert.equal(timers.at(-1).delay, 60 * 60 * 1000);
  } finally {
    scheduler.stopBackupScheduler(); global.setTimeout = oldTimeout; global.clearTimeout = oldClear;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[schedulerPath];
  }
});

test("backup scheduler retries transient schedule-read failures after a bounded delay", async () => {
  const schedulerPath = path.resolve(__dirname, "../../backupScheduler.js");
  const oldTimeout = global.setTimeout; const oldClear = global.clearTimeout; const oldEnabled = process.env.ENABLE_CRON;
  const timers = []; let reads = 0;
  global.setTimeout = (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; };
  global.clearTimeout = () => {};
  process.env.ENABLE_CRON = "true";
  const scheduler = require(schedulerPath);
  scheduler.configureForTests({
    dbProvider: () => ({ collection: () => ({ doc: () => ({ get: async () => {
      reads++;
      if (reads === 1) throw Object.assign(new Error("temporary outage"), { code: "UNAVAILABLE" });
      return { exists: true, data: () => ({ schedule: "daily", nextBackup: "2030-01-01T00:00:00.000Z" }) };
    } }) }) }),
    logger: { warn() {}, error() {} },
  });
  try {
    await scheduler.initializeBackupScheduler();
    assert.equal(timers[0].delay, scheduler.RETRY_DELAY_MS);
    await timers[0].callback();
    assert.equal(reads, 2);
    assert.ok(timers.at(-1).delay <= 24 * 60 * 60 * 1000);
  } finally {
    scheduler.stopBackupScheduler(); global.setTimeout = oldTimeout; global.clearTimeout = oldClear;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[schedulerPath];
  }
});

test("backup scheduler delays a thrown non-quota failure before reloading the deadline", async () => {
  const schedulerPath = path.resolve(__dirname, "../../backupScheduler.js");
  const oldTimeout = global.setTimeout; const oldClear = global.clearTimeout; const oldEnabled = process.env.ENABLE_CRON;
  const timers = []; let reads = 0; let backupCalls = 0;
  global.setTimeout = (callback, delay) => { const timer = { callback, delay, cleared: false }; timers.push(timer); return timer; };
  global.clearTimeout = (timer) => { if (timer) timer.cleared = true; };
  process.env.ENABLE_CRON = "true";
  const scheduler = require(schedulerPath);
  scheduler.configureForTests({
    dbProvider: () => ({ collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: true, data: () => ({ schedule: "daily", nextBackup: "2000-01-01T00:00:00.000Z", updatedAt: `revision-${reads}` }) }; } }) }) }),
    runBackup: async () => { backupCalls++; throw Object.assign(new Error("transient backup failure"), { code: "UNAVAILABLE" }); },
    logger: { warn() {}, error() {} },
  });
  try {
    await scheduler.initializeBackupScheduler();
    assert.equal(reads, 1);
    await timers[0].callback();
    assert.equal(backupCalls, 1);
    assert.equal(reads, 1);
    assert.equal(timers.at(-1).delay, scheduler.RETRY_DELAY_MS);
    await timers.at(-1).callback();
    assert.equal(reads, 2);
    assert.ok(timers.at(-1).delay >= 0);
  } finally {
    scheduler.stopBackupScheduler(); global.setTimeout = oldTimeout; global.clearTimeout = oldClear;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[schedulerPath];
  }
});

test("server registers no cron jobs and performs no schedule read when cron is unset or false", () => {
  const serverPath = path.resolve(__dirname, "../../server.js");
  const oldEnabled = process.env.ENABLE_CRON; let cronRegistrations = 0; let scheduleReads = 0; let schedulerStarts = 0;
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "node-cron") return { schedule: () => { cronRegistrations++; } };
    if (request === "./firebase") return { admin: { firestore: { Timestamp: { fromDate: (date) => date } } } };
    if (request === "./index") return { listen: () => ({ close() {} }) };
    if (request === "./middleware/firestore") return { withFirestoreRetry: async () => { scheduleReads++; } };
    if (request === "./backupScheduler") return { initializeBackupScheduler: async () => { schedulerStarts++; }, stopBackupScheduler() {} };
    return original.call(this, request, parent, isMain);
  };
  try {
    for (const enabled of [undefined, "false"]) {
      if (enabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = enabled;
      delete require.cache[serverPath]; require(serverPath);
    }
  } finally {
    Module._load = original;
    if (oldEnabled === undefined) delete process.env.ENABLE_CRON; else process.env.ENABLE_CRON = oldEnabled;
    delete require.cache[serverPath];
  }
  assert.equal(cronRegistrations, 0);
  assert.equal(scheduleReads, 0);
  assert.equal(schedulerStarts, 0);
});

test("user create/read/update/delete uses canonical uid from either route param", async () => {
  const docs = new Map(); const deleted = []; const authUsers = []; const invalidated = [];
  const users = { doc(uid) { return { get: async () => ({ exists: docs.has(uid), id: uid, data: () => docs.get(uid) }), set: async (data, options) => docs.set(uid, options?.merge ? { ...docs.get(uid), ...data } : data), delete: async () => docs.delete(uid) }; } };
  const admin = { auth: () => ({ createUser: async (data) => { authUsers.push(data.uid); return { uid: data.uid }; }, updateUser: async (uid) => authUsers.push(uid), deleteUser: async (uid) => deleted.push(uid) }) };
  const firestore = Object.assign(() => ({ collection: () => ({ doc: () => ({ set: async () => {} }), add: async () => {} }) }), { FieldValue: { serverTimestamp: () => null } });
  const modulePath = path.resolve(__dirname, "../../firestore/main/controller/userController.js");
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "../models/userModel.js") return { getUserCollection: () => users };
    if (request === "../../../firebase") return { admin };
    if (request === "../../../authentication") return { invalidateUserRoleCache: (uid) => invalidated.push(uid) };
    if (request === "firebase-admin") return { firestore };
    if (request === "../../../modules/email/emailController") return { sendPasswordResetEmail: async () => {} };
    return original.call(this, request, parent, isMain);
  };
  let controller;
  try { delete require.cache[modulePath]; controller = require(modulePath); } finally { Module._load = original; }
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, send(value) { this.body = value; return this; } });
  const req = { body: { uid: "canonical-uid", email: "a@b.com", password: "secret", displayName: "A", role: "Teacher" }, user: { uid: "admin", role: "Super Admin" }, params: {} };
  let res = response(); await controller.addUser(req, res); assert.equal(res.statusCode, 201);
  for (const params of [{ id: "canonical-uid" }, { uid: "canonical-uid" }]) { res = response(); await controller.getUserByID({ params }, res); assert.equal(res.body.uid, "canonical-uid"); }
  res = response(); await controller.updateUser({ ...req, params: { uid: "canonical-uid" }, body: { displayName: "Updated" } }, res); assert.equal(res.statusCode, 200);
  res = response(); await controller.deleteUser({ params: { id: "canonical-uid" } }, res); assert.equal(res.statusCode, 200);
  assert.deepEqual(deleted, ["canonical-uid"]); assert.deepEqual(authUsers, ["canonical-uid", "canonical-uid"]);
  assert.deepEqual(invalidated, ["canonical-uid", "canonical-uid", "canonical-uid"]);
});
