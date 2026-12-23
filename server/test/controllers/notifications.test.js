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
    if (name === "../models/notificationModel") return { getNotificationCollection: () => ({ doc: (id) => {
      const ref = {
        get: async () => {
          if (state.appendOnNextRead && id === "student") {
            state.appendOnNextRead = false;
            state.student.alice.push({ notifID: "concurrent", isRead: false });
          }
          return { exists: Object.hasOwn(state, id), data: () => state[id], get: (field) => state[id]?.[field] };
        },
        set: async (value, options) => { state[id] = options?.merge ? { ...state[id], ...value } : value; },
      };
      ref.firestore = { runTransaction: async (callback) => callback({ get: (target) => target.get(), set: (target, value, options) => target.set(value, options) }) };
      return ref;
    } }) };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return require(filename); } finally { Module._load = original; }
}

test("self notifications read and update only the authenticated UID's bucket", async () => {
  const state = { appendOnNextRead: false, student: { alice: [{ notifID: "a", isRead: false }], bob: [{ notifID: "b", isRead: false }] } };
  const controller = loadController(state);
  const own = response();
  await controller.getOwnNotifications(request({ user: { uid: "alice", role: "Student" } }), own);
  assert.deepEqual(own.body.notifications.map((item) => item.notifID), ["a"]);
  const changed = response();
  await controller.updateOwnNotificationReadStatus(request({ user: { uid: "alice", role: "Student" }, body: { notifID: "a" } }), changed);
  assert.equal(state.student.alice[0].isRead, true);
  assert.equal(state.student.bob[0].isRead, false);
  state.appendOnNextRead = true;
  const afterConcurrentAppend = response();
  await controller.updateOwnNotificationReadStatus(request({ user: { uid: "alice", role: "Student" }, body: { notifID: "a" } }), afterConcurrentAppend);
  assert.deepEqual(state.student.alice.map((item) => item.notifID), ["a", "concurrent"]);
  const forbidden = response();
  await controller.getOwnNotifications(request({ user: { uid: "alice", role: "Admin" } }), forbidden);
  assert.equal(forbidden.statusCode, 403);
  const crossUser = response();
  await controller.updateOwnNotificationReadStatus(request({ user: { uid: "alice", role: "Student" }, body: { notifID: "b" } }), crossUser);
  assert.equal(crossUser.statusCode, 404);
  assert.equal(state.student.bob[0].isRead, false);
});

test("guidance notifications aggregate guidance buckets", async () => {
  const controller = loadController({
    request: { data: [{ notifID: "r", subject: "request" }] },
    referral: { data: [{ notifID: "f", subject: "referral" }] },
    cases: { data: [{ notifID: "c", subject: "case" }] },
    records: { data: [{ notifID: "s", subject: "record" }] },
  });
  const res = response();
  await controller.getGuidanceNotifications(request(), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.notifications.map((item) => item.collectionType), ["request", "referral", "cases", "records"]);
});
