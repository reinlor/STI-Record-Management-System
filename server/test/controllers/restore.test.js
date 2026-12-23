"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const realFs = require("node:fs");
const os = require("node:os");
const { Readable } = require("node:stream");
const { response, request } = require("../helpers/fakes");

async function withRestoreController(options, run) {
  const filename = path.resolve(__dirname, "../../firestore/backup/controller/restoreController.js");
  const sandboxTmp = realFs.mkdtempSync(path.join(os.tmpdir(), "restore-test-"));
  const repoTmpDir = path.resolve(__dirname, "../../tmp");
  const mapPath = (target) => {
    const resolved = path.resolve(target);
    if (resolved.startsWith(repoTmpDir + path.sep) || resolved === repoTmpDir) {
      return path.join(sandboxTmp, path.relative(repoTmpDir, resolved));
    }
    return target;
  };

  const fsMock = {
    existsSync: (p) => (String(p).endsWith("tokens.json") ? false : realFs.existsSync(mapPath(p))),
    mkdirSync: (p, opts) => realFs.mkdirSync(mapPath(p), opts),
    createWriteStream: (p, opts) => realFs.createWriteStream(mapPath(p), opts),
    statSync: (p) => realFs.statSync(mapPath(p)),
    readFileSync: (p, enc) => realFs.readFileSync(mapPath(p), enc),
    unlinkSync: (p) => realFs.unlinkSync(mapPath(p)),
  };

  const state = {
    batchSizes: [],
    activeCommits: 0,
    maxConcurrency: 0,
    writes: [],
    liveUsers: options.liveUsers || {},
    backupLogs: [],
    failBatchCommit: Boolean(options.failBatchCommit),
    failQueryError: options.failQueryError || null,
    failDriveError: options.failDriveError || null,
    driveHeaders: options.driveHeaders || {},
    drivePayload: options.drivePayload ?? JSON.stringify({ students: [] }),
    beforeUserRead: options.beforeUserRead,
    downgradeBetweenReadAndWrite: Boolean(options.downgradeBetweenReadAndWrite),
    transactionRetries: 0,
  };

  const db = {
    collection(name) {
      return {
        where() { return this; },
        orderBy() { return this; },
        limit() { return this; },
        async get() {
          if (state.failQueryError) throw state.failQueryError;
          return {
            empty: false,
            docs: [{ id: "backup-1", data: () => ({ fileId: "drive-file-1", fileName: "backup-test.json" }) }],
          };
        },
        doc(id) {
          return {
            id,
            collection: name,
            async get() {
              if (state.failQueryError) throw state.failQueryError;
              const liveData = name === "users" ? state.liveUsers[id] : undefined;
              return { id, exists: Boolean(liveData), data: () => liveData || {} };
            },
          };
        },
        async add(entry) {
          state.backupLogs.push(entry);
          return { id: `log-${state.backupLogs.length}` };
        },
      };
    },
    batch() {
      const ops = [];
      return {
        set(ref, data) {
          ops.push({ collection: ref.collection, id: ref.id, data });
          return this;
        },
        async commit() {
          state.activeCommits++;
          state.maxConcurrency = Math.max(state.maxConcurrency, state.activeCommits);
          state.batchSizes.push(ops.length);
          await new Promise((resolve) => setTimeout(resolve, 10));
          try {
            if (state.failBatchCommit) {
              const err = new Error("C:\\secret\\internal\\provider-commit-failure");
              err.code = "internal";
              throw err;
            }
            state.writes.push(...ops);
          } finally {
            state.activeCommits--;
          }
        },
      };
    },
    async runTransaction(callback) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const ops = [];
        state.activeCommits++;
        state.maxConcurrency = Math.max(state.maxConcurrency, state.activeCommits);
        try {
          const result = await callback({
            async get(ref) {
              if (ref.collection === "users" && state.beforeUserRead) state.beforeUserRead(state, ref.id);
              const data = ref.collection === "users" ? { ...state.liveUsers[ref.id] } : undefined;
              return { exists: Boolean(data), data: () => data || {} };
            },
            set(ref, data) {
              if (ref.collection === "users" && state.downgradeBetweenReadAndWrite && state.transactionRetries === 0) {
                state.liveUsers[ref.id].role = "Student";
                state.transactionRetries++;
                throw Object.assign(new Error("simulated transaction conflict"), { code: "SIMULATED_CONFLICT" });
              }
              ops.push({ collection: ref.collection, id: ref.id, data });
            },
          });
          state.batchSizes.push(ops.length);
          if (state.failBatchCommit && ops.length) {
            const err = new Error("C:\\secret\\internal\\provider-commit-failure");
            err.code = "internal";
            throw err;
          }
          state.writes.push(...ops);
          return result;
        } catch (error) {
          if (error.code !== "SIMULATED_CONFLICT" || attempt === 2) throw error;
        } finally { state.activeCommits--; }
      }
    },
  };

  const admin = {
    firestore: Object.assign(() => db, {
      FieldValue: { serverTimestamp: () => "now" },
    }),
  };

  const drive = {
    files: {
      async get() {
        if (state.failDriveError) throw state.failDriveError;
        const data = Buffer.isBuffer(state.drivePayload)
          ? state.drivePayload
          : Buffer.from(state.drivePayload, "utf8");
        const chunkSize = options.chunkSize || Math.max(1, data.length);
        const chunks = [];
        for (let i = 0; i < data.length; i += chunkSize) {
          chunks.push(data.subarray(i, i + chunkSize));
        }
        return {
          headers: state.driveHeaders,
          data: Readable.from(chunks),
        };
      },
    },
  };

  class OAuth2 {
    setCredentials() {}
  }

  const prevMaxBytes = process.env.RESTORE_MAX_BYTES;
  const prevMaxDocs = process.env.RESTORE_MAX_DOCS;
  if (options.maxBytes !== undefined) process.env.RESTORE_MAX_BYTES = String(options.maxBytes);
  if (options.maxDocs !== undefined) process.env.RESTORE_MAX_DOCS = String(options.maxDocs);

  const original = Module._load;
  const oldLog = console.log;
  const oldError = console.error;
  const errorLogs = [];
  console.log = () => {};
  console.error = (...args) => errorLogs.push(args);

  Module._load = function (name, parent, main) {
    if (name === "firebase-admin") return admin;
    if (name === "googleapis") return { google: { auth: { OAuth2 }, drive: () => drive } };
    if (name === "fs") return fsMock;
    return original.call(this, name, parent, main);
  };

  try {
    delete require.cache[filename];
    const controller = require(filename);
    await run({ controller, state, sandboxTmp, errorLogs });
  } finally {
    Module._load = original;
    console.log = oldLog;
    console.error = oldError;
    if (prevMaxBytes === undefined) delete process.env.RESTORE_MAX_BYTES;
    else process.env.RESTORE_MAX_BYTES = prevMaxBytes;
    if (prevMaxDocs === undefined) delete process.env.RESTORE_MAX_DOCS;
    else process.env.RESTORE_MAX_DOCS = prevMaxDocs;
    delete require.cache[filename];
    realFs.rmSync(sandboxTmp, { recursive: true, force: true });
  }
}

test("restore rejects oversized files by header and streamed bytes with zero writes and cleans temp file", async () => {
  await withRestoreController(
    {
      maxBytes: 128,
      driveHeaders: { "content-length": "512" },
      drivePayload: JSON.stringify({ students: [] }),
    },
    async ({ controller, state, sandboxTmp }) => {
      const res = response();
      await controller.restoreBackup(request({ requestId: "req-size-hdr" }), res);
      assert.equal(res.statusCode, 413);
      assert.equal(res.body.requestId, "req-size-hdr");
      assert.equal(state.batchSizes.length, 0);
      assert.deepEqual(realFs.readdirSync(sandboxTmp), []);
    }
  );

  await withRestoreController(
    {
      maxBytes: 64,
      chunkSize: 20,
      drivePayload: JSON.stringify({ students: [{ id: "1", data: { pad: "x".repeat(200) } }] }),
    },
    async ({ controller, state, sandboxTmp }) => {
      const res = response();
      await controller.restoreBackup(request({ requestId: "req-size-stream" }), res);
      assert.equal(res.statusCode, 413);
      assert.equal(res.body.requestId, "req-size-stream");
      assert.equal(state.batchSizes.length, 0);
      assert.deepEqual(realFs.readdirSync(sandboxTmp), []);
    }
  );
});

test("restore skips legacy backupSettings while rejecting unknown collections, malformed shapes, and excessive doc count", async () => {
  const invalidPayloads = [
    ["unknown collection", JSON.stringify({ secretCollection: [{ id: "1", data: { a: 1 } }] }), 400],
    ["non-object root", JSON.stringify([{ id: "1", data: {} }]), 400],
    ["non-array collection", JSON.stringify({ students: { id: "1", data: {} } }), 400],
    ["invalid doc id slash", JSON.stringify({ students: [{ id: "a/b", data: {} }] }), 400],
    ["invalid doc id reserved", JSON.stringify({ students: [{ id: "__name__", data: {} }] }), 400],
    ["array doc data", JSON.stringify({ students: [{ id: "s1", data: ["not-object"] }] }), 400],
    ["null doc data", JSON.stringify({ students: [{ id: "s1", data: null }] }), 400],
    ["invalid json", "{broken-json", 400],
    ["too many docs", JSON.stringify({ students: [{ id: "1", data: {} }, { id: "2", data: {} }, { id: "3", data: {} }] }), 413],
  ];

  await withRestoreController({ drivePayload: JSON.stringify({ backupSettings: [{ id: "lock", data: { ownerId: "x" } }] }) }, async ({ controller, state }) => {
    const res = response();
    await controller.restoreBackup(request(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(state.writes.length, 0);
  });

  for (const [label, payload, expectedStatus] of invalidPayloads) {
    await withRestoreController({ maxDocs: 2, drivePayload: payload }, async ({ controller, state, sandboxTmp }) => {
      const res = response();
      await controller.restoreBackup(request({ requestId: `req-${label}` }), res);
      assert.equal(res.statusCode, expectedStatus, label);
      assert.equal(state.batchSizes.length, 0, `${label}: expected zero batch commits`);
      assert.equal(state.writes.length, 0, `${label}: expected zero writes`);
      assert.deepEqual(realFs.readdirSync(sandboxTmp), [], `${label}: temp file must be removed`);
    });
  }
});

test("restore processes >500 docs sequentially in batches <= 400 and cleans temp file", async () => {
  const docs = Array.from({ length: 950 }, (_, i) => ({ id: `stu-${i}`, data: { index: i } }));
  await withRestoreController({ drivePayload: JSON.stringify({ students: docs }) }, async ({ controller, state, sandboxTmp }) => {
    const res = response();
    await controller.restoreBackup(request({ requestId: "req-seq" }), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.restoredDocs, 950);
    assert.deepEqual(state.batchSizes, [400, 400, 150]);
    assert.ok(state.batchSizes.every((size) => size <= 400));
    assert.equal(state.maxConcurrency, 1);
    assert.equal(state.writes.length, 950);
    assert.equal(state.backupLogs.length, 1);
    assert.deepEqual(realFs.readdirSync(sandboxTmp), []);
  });
});

test("restore preserves roles on existing live users and reports skipped overwrites", async () => {
  await withRestoreController({
    liveUsers: { "existing-user": { role: "Super Admin", displayName: "Live" } },
    drivePayload: JSON.stringify({ users: [
      { id: "existing-user", data: { role: "Student", displayName: "Snapshot" } },
      { id: "new-user", data: { role: "Teacher", displayName: "New" } },
    ] }),
  }, async ({ controller, state }) => {
    const res = response();
    await controller.restoreBackup(request(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.skippedRoleOverwrites, 1);
    assert.match(res.body.note, /does not recreate deleted Auth identities/);
    assert.equal(state.writes.find((write) => write.id === "existing-user").data.role, "Super Admin");
    assert.equal(state.writes.find((write) => write.id === "existing-user").data.displayName, "Snapshot");
    assert.equal(state.writes.find((write) => write.id === "new-user").data.role, "Teacher");
  });
});

test("restore preserves a concurrent role downgrade between transaction read and write", async () => {
  await withRestoreController({
    liveUsers: { "moving-user": { role: "Admin", displayName: "Live" } },
    downgradeBetweenReadAndWrite: true,
    drivePayload: JSON.stringify({ users: [{ id: "moving-user", data: { role: "Super Admin", displayName: "Snapshot" } }] }),
  }, async ({ controller, state }) => {
    const res = response();
    await controller.restoreBackup(request(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(state.writes[0].data.role, "Student");
    assert.equal(state.transactionRetries, 1);
  });
});

test("restore deletes temp file on commit error and sanitizes responses and logs", async () => {
  await withRestoreController(
    {
      failBatchCommit: true,
      drivePayload: JSON.stringify({ students: [{ id: "s1", data: { ok: true } }] }),
    },
    async ({ controller, sandboxTmp, errorLogs }) => {
      const res = response();
      await controller.restoreBackup(request({ requestId: "req-commit-err" }), res);

      assert.equal(res.statusCode, 500);
      assert.equal(res.body.error, "Restore failed.");
      assert.equal(res.body.requestId, "req-commit-err");
      assert.equal(JSON.stringify(res.body).includes("provider-commit-failure"), false);
      assert.equal(JSON.stringify(res.body).includes("C:\\secret"), false);
      assert.deepEqual(realFs.readdirSync(sandboxTmp), []);
      assert.equal(errorLogs.length, 1);
      assert.deepEqual(errorLogs[0][1], { name: "Error", code: "internal", requestId: "req-commit-err" });
    }
  );

  const secretErr = new Error("/etc/private/drive-secret-token");
  secretErr.code = "EACCES";
  await withRestoreController({ failDriveError: secretErr }, async ({ controller, sandboxTmp, errorLogs }) => {
    const res = response();
    await controller.restoreBackup(request(), res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, "Restore failed.");
    assert.ok(res.body.requestId);
    assert.equal(res.headers["X-Request-Id"], res.body.requestId);
    assert.equal(JSON.stringify(res.body).includes("/etc/private"), false);
    assert.equal(JSON.stringify(res.body).includes("drive-secret-token"), false);
    assert.deepEqual(realFs.readdirSync(sandboxTmp), []);
    assert.equal(errorLogs.length, 1);
    assert.deepEqual(Object.keys(errorLogs[0][1]).sort(), ["code", "name", "requestId"]);
  });

  const queryErr = new Error("firestore-secret-endpoint");
  queryErr.code = 14;
  await withRestoreController({ failQueryError: queryErr }, async ({ controller }) => {
    const listRes = response();
    await controller.getAvailableBackups(request({ requestId: "req-list" }), listRes);
    assert.equal(listRes.statusCode, 500);
    assert.equal(listRes.body.error, "Failed to fetch backups.");
    assert.equal(listRes.body.requestId, "req-list");
    assert.equal(JSON.stringify(listRes.body).includes("firestore-secret-endpoint"), false);

    const getRes = response();
    await controller.getBackupData(request({ requestId: "req-get", params: { backupId: "b1" } }), getRes);
    assert.equal(getRes.statusCode, 500);
    assert.equal(getRes.body.error, "Failed to fetch backup details.");
    assert.equal(getRes.body.requestId, "req-get");
    assert.equal(JSON.stringify(getRes.body).includes("firestore-secret-endpoint"), false);
  });
});
