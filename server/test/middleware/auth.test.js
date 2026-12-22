"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request, createFirestore, fakeAuth } = require("../helpers/fakes");
const { requireRole } = require("../../middleware/rbac");

function loadAuth(admin) {
  const filename = path.resolve(__dirname, "../../authentication.js");
  const original = Module._load;
  Module._load = function (name, parent, main) { if (name === "./firebase") return { admin }; return original.call(this, name, parent, main); };
  try { delete require.cache[filename]; return require(filename); } finally { Module._load = original; }
}

test("authentication rejects missing and invalid tokens, and resolves role from users/{uid}", async () => {
  const db = createFirestore({ users: { "user-1": { role: "Teacher" } } });
  const auth = loadAuth({ auth: () => fakeAuth({ valid: { uid: "user-1" } }), firestore: () => db });
  const missing = response();
  await auth(request(), missing, () => assert.fail("must reject missing credentials"));
  assert.equal(missing.statusCode, 401);
  const invalid = response();
  const oldWarn = console.warn; console.warn = () => {};
  try { await auth(request({ headers: { authorization: "Bearer bad" } }), invalid, () => assert.fail("must reject invalid token")); }
  finally { console.warn = oldWarn; }
  assert.equal(invalid.statusCode, 401);
  const req = request({ headers: { authorization: "Bearer valid" } });
  await auth(req, response(), () => {});
  assert.deepEqual([req.user.uid, req.user.role], ["user-1", "Teacher"]);
});

test("authentication verifies session cookies and leaves missing user documents without a role", async () => {
  const db = createFirestore({ users: { "user-1": { role: "Admin" } } });
  const authClient = fakeAuth({ session: { uid: "user-1" }, orphan: { uid: "missing-user" } });
  let sessionVerified = false;
  const originalVerify = authClient.verifySessionCookie;
  authClient.verifySessionCookie = async (...args) => { sessionVerified = true; return originalVerify(...args); };
  const auth = loadAuth({ auth: () => authClient, firestore: () => db });
  const req = request({ cookies: { session: "session" } });
  await auth(req, response(), () => {});
  assert.equal(sessionVerified, true);
  assert.deepEqual([req.user.uid, req.user.role], ["user-1", "Admin"]);

  const missingReq = request({ headers: { authorization: "Bearer orphan" } });
  await auth(missingReq, response(), () => {});
  assert.equal(missingReq.user.uid, "missing-user");
  assert.equal(missingReq.user.role, undefined);
  const denied = response();
  requireRole(["Admin"])(missingReq, denied, () => assert.fail("missing user docs have no authorized role"));
  assert.equal(denied.statusCode, 403);
});

test("role middleware returns 401 without identity and 403 for disallowed roles", () => {
  for (const [req, expected] of [[request(), 401], [request({ user: { uid: "u", role: "Student" } }), 403]]) {
    const res = response(); let called = false;
    requireRole(["Admin"])(req, res, () => { called = true; });
    assert.equal(res.statusCode, expected); assert.equal(called, false);
  }
});

test("authentication fails closed with 503 if role lookup throws after token verification", async () => {
  const failingDb = { collection: () => ({ doc: () => ({ get: async () => { throw new Error("firestore unavailable"); } }) }) };
  const auth = loadAuth({ auth: () => fakeAuth({ valid: { uid: "user-1" } }), firestore: () => failingDb });
  const res = response();
  const oldWarn = console.warn; console.warn = () => {};
  try {
    await auth(request({ headers: { authorization: "Bearer valid" } }), res, () => assert.fail("must not pass when role lookup fails"));
  } finally {
    console.warn = oldWarn;
  }
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, "Unable to verify user permissions");
});
