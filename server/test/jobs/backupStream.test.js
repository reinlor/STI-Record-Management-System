"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { Writable } = require("node:stream");

test("backup propagates delayed stream errors and closes output before unlink", async () => {
  const filename = path.resolve(__dirname, "../../firestore/backup/controller/backupController.js");
  const state = { closed: false, unlinkedAfterClose: false, uploads: 0 };
  const stream = new Writable({ write(_chunk, _encoding, callback) { setTimeout(() => callback(new Error("stream failure")), 5); } });
  stream.on("close", () => { state.closed = true; });
  const fsMock = {
    existsSync: (file) => !String(file).endsWith("tokens.json"),
    mkdirSync() {}, createWriteStream: () => stream,
    unlinkSync() { state.unlinkedAfterClose = state.closed; },
    renameSync() { assert.fail("failed stream must not be published"); },
  };
  const db = {
    collection(name) { return { doc(id) { const ref = { path: `${name}/${id}` }; return { ...ref, get: async () => ({ exists: false }), set: async () => {} }; }, add: async () => ({ id: "log" }), where() { return this; }, async get() { return { empty: true, forEach() {} }; } }; },
    async runTransaction(callback) { return callback({ get: async () => ({ exists: false }), set() {}, delete() {} }); },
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
  const oldError = console.error;
  console.error = () => {};
  try {
    delete require.cache[filename];
    const controller = require(filename);
    const result = await controller.runBackup();
    assert.equal(result.success, false);
    assert.equal(state.uploads, 0);
    assert.equal(state.closed, true);
    assert.equal(state.unlinkedAfterClose, true);
  } finally {
    Module._load = original;
    console.error = oldError;
    delete require.cache[filename];
  }
});
