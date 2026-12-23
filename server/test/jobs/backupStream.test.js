"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { Writable } = require("node:stream");

test("backup propagates delayed stream errors and closes output before unlink", async () => {
  const filename = path.resolve(__dirname, "../../firestore/backup/controller/backupController.js");
  const state = { closed: false, unlinkedAfterClose: false, uploads: 0, transactions: 0, releaseFailures: 0, logs: [] };
  const stream = new Writable({ write(_chunk, _encoding, callback) { const error = Object.assign(new Error("stream failure"), { code: "STREAM_BROKEN" }); setTimeout(() => callback(error), 5); } });
  stream.on("close", () => { state.closed = true; });
  const fsMock = {
    existsSync: (file) => !String(file).endsWith("tokens.json"),
    mkdirSync() {}, createWriteStream: () => stream,
    unlinkSync() { state.unlinkedAfterClose = state.closed; },
    renameSync() { assert.fail("failed stream must not be published"); },
  };
  const db = {
    collection(name) { return { doc(id) { const ref = { path: `${name}/${id}` }; return { ...ref, get: async () => ({ exists: false }), set: async () => {} }; }, add: async (entry) => { state.logs.push(entry); return { id: "log" }; }, where() { return this; }, async get() { return { empty: true, forEach() {} }; } }; },
    async runTransaction(callback) { state.transactions++; if (state.transactions > 1) { state.releaseFailures++; throw Object.assign(new Error("private lock provider detail"), { code: "LOCK_UNAVAILABLE" }); } return callback({ get: async () => ({ exists: false }), set() {}, delete() {} }); },
    async listCollections() { return [{ id: "records", orderBy() { return this; }, limit() { return this; }, async get() { await new Promise((resolve) => setTimeout(resolve, 20)); return { empty: true, docs: [] }; } }]; },
  };
  const admin = { firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => "now" } }) };
  class OAuth2 { setCredentials() {} }
  const drive = { files: { create: async () => { state.uploads++; return { data: {} }; } } };
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "firebase-admin") return admin;
    if (request === "googleapis") return { google: { auth: { OAuth2 }, drive: () => drive } };
    if (request === "fs") return fsMock;
    return original.call(this, request, parent, isMain);
  };
  const oldError = console.error; const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    delete require.cache[filename];
    const controller = require(filename);
    const result = await controller.runBackup();
    assert.equal(result.success, false);
    assert.equal(result.errorCode, "STREAM_BROKEN");
    assert.equal(state.uploads, 0);
    assert.equal(state.closed, true);
    assert.equal(state.unlinkedAfterClose, true);
    assert.equal(state.releaseFailures, 3);
    assert.equal(state.transactions, 4);
    assert.equal(logged.length, 2);
    assert.equal(JSON.stringify(logged).includes("private lock provider detail"), false);
    assert.deepEqual(logged[1][1], { attempts: 3, code: "LOCK_UNAVAILABLE" });
    assert.equal(state.logs[0].status, "failed");
    assert.equal(state.logs[0].error, "stream failure");
  } finally {
    Module._load = original;
    console.error = oldError;
    delete require.cache[filename];
  }
});
