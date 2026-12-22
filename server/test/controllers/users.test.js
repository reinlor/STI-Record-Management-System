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
    if (name === "../../../authentication") return { invalidateUserRoleCache() {} };
    if (name === "firebase-admin") return { firestore };
    if (name === "../../../modules/email/emailController") return { sendPasswordResetEmail: async () => {} };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return { controller: require(filename), docs, authCalls }; }
  finally { Module._load = original; }
}

function loadAuthMiddleware(userDocs, tokens) {
  const filename = path.resolve(__dirname, "../../authentication.js");
  const admin = {
    auth: () => ({
      verifyIdToken: async (token) => {
        if (!tokens[token]) throw new Error("invalid token");
        return { ...tokens[token] };
      },
      verifySessionCookie: async () => { throw new Error("invalid cookie"); },
    }),
    firestore: () => ({ collection: () => ({ doc: (uid) => ({
      get: async () => ({ exists: userDocs.has(uid), data: () => userDocs.get(uid) }),
    }) }) }),
  };
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "./firebase") return { admin };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return require(filename); }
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

test("login profile lookup returns only the authenticated user's own document", async () => {
  const { controller, docs } = loadUserController();
  docs.set("student-1", { uid: "student-1", role: "Student", displayName: "Student One" });
  docs.set("teacher-2", { uid: "teacher-2", role: "Teacher", displayName: "Teacher Two" });

  const res = response();
  await controller.getSessionUser(request({
    user: { uid: "student-1", role: "Student" },
    params: { id: "teacher-2" },
    body: { uid: "teacher-2", role: "Admin" },
  }), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.user, { uid: "student-1", role: "Student", displayName: "Student One" });
});

test("GET /user/me returns the canonical role from req.user", async () => {
  const { controller, docs } = loadUserController();
  docs.set("admin-1", { uid: "admin-1", displayName: "Admin User" });

  const res = response();
  await controller.getSessionUser(request({
    user: { uid: "admin-1", role: "Super Admin" },
    body: { role: "Student" },
  }), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.user, { uid: "admin-1", displayName: "Admin User", role: "Super Admin" });
});

test("GET /user/me verifies a bearer token and returns only its caller profile", async () => {
  const { controller, docs } = loadUserController();
  const uid = "student-authenticated";
  docs.set(uid, { uid, role: "Student", displayName: "Own Profile" });
  docs.set("other-user", { uid: "other-user", role: "Admin", displayName: "Other Profile" });
  const authenticate = loadAuthMiddleware(docs, { valid: { uid } });

  const validRequest = request({ headers: { authorization: "Bearer valid" } });
  const validResponse = response();
  await authenticate(validRequest, validResponse, () => controller.getSessionUser(validRequest, validResponse));
  assert.equal(validResponse.statusCode, 200);
  assert.deepEqual(validResponse.body.user, { uid, role: "Student", displayName: "Own Profile" });

  for (const authorization of [undefined, "Bearer invalid"]) {
    const rejectedRequest = request({ headers: authorization ? { authorization } : {} });
    const rejectedResponse = response();
    await authenticate(rejectedRequest, rejectedResponse, () => assert.fail("invalid credentials must not reach /me"));
    assert.equal(rejectedResponse.statusCode, 401);
    assert.equal(rejectedResponse.body.error, "Authentication required");
  }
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
