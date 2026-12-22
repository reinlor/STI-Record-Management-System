"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request } = require("../helpers/fakes");

function loadUserController() {
  const filename = path.resolve(__dirname, "../../firestore/main/controller/userController.js");
  const docs = new Map();
  const authCalls = { created: [], updated: [], deleted: [] };
  const users = { doc(uid) { return {
    get: async () => ({ id: uid, exists: docs.has(uid), data: () => docs.get(uid) }),
    set: async (value, options = {}) => docs.set(uid, options.merge ? { ...docs.get(uid), ...value } : value),
    delete: async () => docs.delete(uid),
  }; } };
  const admin = { auth: () => ({
    createUser: async (data) => { authCalls.created.push(data); return { uid: data.uid }; },
    updateUser: async (uid, data) => authCalls.updated.push({ uid, data }),
    deleteUser: async (uid) => authCalls.deleted.push(uid),
  }) };
  const firestore = Object.assign(() => ({ collection: () => ({ add: async () => ({ id: "audit" }), orderBy() { return this; }, get: async () => ({ docs: [] }) }) }), { FieldValue: { serverTimestamp: () => "now" } });
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "../models/userModel.js") return { getUserCollection: () => users };
    if (name === "../../../firebase") return { admin };
    if (name === "firebase-admin") return { firestore };
    if (name === "../../../modules/email/emailController") return { sendPasswordResetEmail: async () => {} };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return { controller: require(filename), docs, authCalls }; }
  finally { Module._load = original; }
}

test("user controller blocks Admin Super Admin assignment and strips unauthorized update fields", async () => {
  const { controller, docs } = loadUserController();
  const denied = response();
  await controller.addUser({ user: { uid: "admin", role: "Admin" }, body: { uid: "new-user", email: "new@example.edu", password: "pw", role: "Super Admin", isSuperAdmin: true } }, denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(docs.has("new-user"), false);

  docs.set("target", { uid: "target", role: "Teacher", displayName: "Before" });
  const roleDenied = response();
  await controller.updateUser({ user: { uid: "admin", role: "Admin" }, params: { uid: "target" }, body: { role: "Super Admin" } }, roleDenied);
  assert.equal(roleDenied.statusCode, 403);
  assert.equal(docs.get("target").role, "Teacher");
  const updated = response();
  await controller.updateUser({ user: { uid: "root", role: "Super Admin" }, params: { uid: "target" }, body: { displayName: "After", uid: "attacker", isSuperAdmin: true } }, updated);
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(docs.get("target"), { uid: "target", role: "Teacher", displayName: "After" });
  assert.deepEqual(updated.body.updates, { displayName: "After" });
});

test("deleteUser removes both Firebase Auth user and Firestore user document", async () => {
  const { controller, docs, authCalls } = loadUserController();
  docs.set("target", { uid: "target", role: "Teacher" });
  const res = response();
  await controller.deleteUser({ params: { id: "target" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(docs.has("target"), false);
  assert.deepEqual(authCalls.deleted, ["target"]);
});

test("audit log is available to guidance roles and blocked for Teachers and Students", async () => {
  const { controller } = loadUserController();
  const { requireGuidanceRole } = require("../../middleware/rbac");
  for (const role of ["Admin", "Disciplinary", "Super Admin"]) {
    const res = response(); let passed = false;
    requireGuidanceRole(request({ user: { uid: "u", role } }), res, () => { passed = true; });
    assert.equal(passed, true);
    await controller.getAuditLog(request({ user: { uid: "u", role } }), res);
    assert.equal(res.statusCode, 200);
  }
  for (const role of ["Teacher", "Student"]) {
    const res = response(); let passed = false;
    requireGuidanceRole(request({ user: { uid: "u", role } }), res, () => { passed = true; });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  }
});
