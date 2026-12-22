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
  const ok = response();
  let user;
  await auth(request({ headers: { authorization: "Bearer valid" } }), ok, () => { user = ok.user; });
  assert.equal(user, undefined);
  // Middleware places identity on the request supplied by the caller.
  const req = request({ headers: { authorization: "Bearer valid" } });
  await auth(req, response(), () => {});
  assert.deepEqual([req.user.uid, req.user.role], ["user-1", "Teacher"]);
});

test("role middleware returns 401 without identity and 403 for disallowed roles", () => {
  for (const [req, expected] of [[request(), 401], [request({ user: { uid: "u", role: "Student" } }), 403]]) {
    const res = response(); let called = false;
    requireRole(["Admin"])(req, res, () => { called = true; });
    assert.equal(res.statusCode, expected); assert.equal(called, false);
  }
});
