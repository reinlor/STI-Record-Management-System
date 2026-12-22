"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request } = require("../helpers/fakes");

function loadController(state) {
  const filename = path.resolve(__dirname, "../../firestore/main/controller/notificationController.js");
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "../models/notificationModel") return { getNotificationCollection: () => ({ doc: (id) => ({
      get: async () => ({ exists: Object.hasOwn(state, id), data: () => state[id] }),
      set: async (value, options) => { state[id] = options?.merge ? { ...state[id], ...value } : value; },
    }) }) };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return require(filename); } finally { Module._load = original; }
}

test("self notifications read and update only the authenticated UID's bucket", async () => {
  const state = { student: { alice: [{ notifID: "a", isRead: false }], bob: [{ notifID: "b", isRead: false }] } };
  const controller = loadController(state);
  const own = response();
  await controller.getOwnNotifications(request({ user: { uid: "alice", role: "Student" } }), own);
  assert.deepEqual(own.body.notifications.map((item) => item.notifID), ["a"]);
  const changed = response();
  await controller.updateOwnNotificationReadStatus(request({ user: { uid: "alice", role: "Student" }, body: { notifID: "a" } }), changed);
  assert.equal(state.student.alice[0].isRead, true);
  assert.equal(state.student.bob[0].isRead, false);
  const forbidden = response();
  await controller.getOwnNotifications(request({ user: { uid: "alice", role: "Admin" } }), forbidden);
  assert.equal(forbidden.statusCode, 403);
});
