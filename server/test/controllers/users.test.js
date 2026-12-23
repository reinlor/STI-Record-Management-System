"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request } = require("../helpers/fakes");

function loadUserController({ revokeError = null, writeError = null } = {}) {
  const filename = path.resolve(__dirname, "../../firestore/main/controller/userController.js");
  const docs = new Map();
  const authCalls = { created: [], updated: [], deleted: [], revoked: [] };
  const cacheInvalidations = [];
  const users = { doc(uid) { return {
    get: async () => ({ id: uid, exists: docs.has(uid), data: () => docs.get(uid) }),
    set: async (value, options = {}) => { if (writeError) throw writeError; docs.set(uid, options.merge ? { ...docs.get(uid), ...value } : value); },
    delete: async () => docs.delete(uid),
  }; } };
  const admin = { auth: () => ({
    createUser: async (data) => { authCalls.created.push(data); return { uid: data.uid }; },
    updateUser: async (uid, data) => authCalls.updated.push({ uid, data }),
    getUser: async (uid) => ({ email: docs.get(uid)?.email, displayName: docs.get(uid)?.displayName, disabled: Boolean(docs.get(uid)?.isArchived) }),
    deleteUser: async (uid) => authCalls.deleted.push(uid),
    revokeRefreshTokens: async (uid) => {
      authCalls.revoked.push(uid);
      if (revokeError) throw revokeError;
    },
  }) };
  const firestore = Object.assign(() => ({ collection: () => ({ add: async () => ({ id: "audit" }), orderBy() { return this; }, get: async () => ({ docs: [] }) }) }), { FieldValue: { serverTimestamp: () => "now" } });
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "../models/userModel.js") return { getUserCollection: () => users };
    if (name === "../../../firebase") return { admin };
    if (name === "../../../authentication") return { invalidateUserRoleCache: (uid) => cacheInvalidations.push(uid) };
    if (name === "firebase-admin") return { firestore };
    if (name === "../../../modules/email/emailController") return { sendPasswordResetEmail: async () => {} };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return { controller: require(filename), docs, authCalls, cacheInvalidations }; }
  finally { Module._load = original; }
}

test("email changes enforce the target role and roll Auth back when the Firestore write fails", async () => {
  const allowed = loadUserController();
  allowed.docs.set("teacher-target", { uid: "teacher-target", role: "Teacher", email: "old@example.edu" });
  const ok = response();
  await allowed.controller.updateUser({ user: { uid: "admin", role: "Admin" }, params: { uid: "teacher-target" }, body: { email: "new@example.edu" } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(allowed.authCalls.updated.length, 1);

  const denied = loadUserController();
  denied.docs.set("admin-target", { uid: "admin-target", role: "Admin", email: "old@example.edu" });
  const forbidden = response();
  await denied.controller.updateUser({ user: { uid: "admin", role: "Admin" }, params: { uid: "admin-target" }, body: { email: "new@example.edu" } }, forbidden);
  assert.equal(forbidden.statusCode, 403);
  assert.equal(denied.authCalls.updated.length, 0);

  const failing = loadUserController({ writeError: new Error("Firestore write failed") });
  failing.docs.set("teacher-target", { uid: "teacher-target", role: "Teacher", email: "old@example.edu" });
  const failed = response();
  await failing.controller.updateUser({ user: { uid: "admin", role: "Admin" }, params: { uid: "teacher-target" }, body: { email: "new@example.edu" } }, failed);
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(failing.authCalls.updated.map((entry) => entry.data.email), ["new@example.edu", "old@example.edu"]);
});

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

test("deleteUser rejects privileged targets before revocation or deletion and permits allowed targets", async () => {
  const { controller, docs, authCalls } = loadUserController();
  docs.set("admin-target", { uid: "admin-target", role: "Admin" });
  const denied = response();
  await controller.deleteUser({ user: { uid: "ordinary-admin", role: "Admin" }, params: { id: "admin-target" } }, denied);
  assert.equal(denied.statusCode, 403);
  assert.deepEqual(authCalls.revoked, []);
  assert.deepEqual(authCalls.deleted, []);
  assert.equal(docs.has("admin-target"), true);

  docs.set("teacher-target", { uid: "teacher-target", role: "Teacher" });
  const permitted = response();
  await controller.deleteUser({ user: { uid: "ordinary-admin", role: "Admin" }, params: { id: "teacher-target" } }, permitted);
  assert.equal(permitted.statusCode, 200);
  assert.deepEqual(authCalls.revoked, ["teacher-target"]);
  assert.deepEqual(authCalls.deleted, ["teacher-target"]);
  assert.equal(docs.has("teacher-target"), false);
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

test("role change and deleteUser revoke refresh tokens and tolerate revocation failures safely", async () => {
  const { controller, docs, authCalls, cacheInvalidations } = loadUserController();
  docs.set("user-role", { uid: "user-role", role: "Admin", displayName: "One" });

  // Non-role update should not revoke refresh tokens
  const sameRoleRes = response();
  await controller.updateUser({
    user: { uid: "root", role: "Super Admin" },
    params: { uid: "user-role" },
    body: { role: "Admin", displayName: "Two" },
  }, sameRoleRes);
  assert.equal(sameRoleRes.statusCode, 200);
  assert.deepEqual(authCalls.revoked, []);

  // Role downgrade revokes refresh tokens and invalidates cache
  const changeRoleRes = response();
  await controller.updateUser({
    user: { uid: "root", role: "Super Admin" },
    params: { uid: "user-role" },
    body: { role: "Student" },
  }, changeRoleRes);
  assert.equal(changeRoleRes.statusCode, 200);
  assert.deepEqual(authCalls.revoked, ["user-role"]);
  assert.ok(cacheInvalidations.includes("user-role"));

  // Delete revokes refresh tokens
  const deleteRes = response();
  await controller.deleteUser({ params: { uid: "user-role" } }, deleteRes);
  assert.equal(deleteRes.statusCode, 200);
  assert.deepEqual(authCalls.revoked, ["user-role", "user-role"]);

  // Revocation error does not fail updateUser or deleteUser and logs only { name, code }
  const secretError = Object.assign(new Error("firebase-admin-secret-token"), { code: "auth/internal-error" });
  const failing = loadUserController({ revokeError: secretError });
  failing.docs.set("target-2", { uid: "target-2", role: "Admin" });
  const oldError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const updateRes = response();
    await failing.controller.updateUser({
      user: { uid: "root", role: "Super Admin" },
      params: { uid: "target-2" },
      body: { role: "Student" },
    }, updateRes);
    assert.equal(updateRes.statusCode, 200);

    const delRes = response();
    await failing.controller.deleteUser({ params: { id: "target-2" } }, delRes);
    assert.equal(delRes.statusCode, 200);
    assert.equal(failing.docs.has("target-2"), false);
  } finally {
    console.error = oldError;
  }
  assert.equal(logged.length, 2);
  assert.equal(JSON.stringify(logged).includes("firebase-admin-secret-token"), false);
  assert.deepEqual(logged[0][1], { name: "Error", code: "auth/internal-error" });
});
