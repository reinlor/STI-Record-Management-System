const test = require("node:test");
const assert = require("node:assert/strict");
const { createPasswordResetHandler, genericResponse } = require("../../modules/email/passwordReset");
const { requireRole } = require("../../middleware/rbac");
const { isOwner, canAssignRole, pickEditableUserFields } = require("../../middleware/securityPolicy");
const requestSanitizer = require("../../middleware/requestSanitizer");
const errorHandler = require("../../middleware/errorHandler");
const securityHeaders = require("../../securityHeader");

function responseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("password reset has the same generic response for existing, missing, and failed delivery", async () => {
  for (const exists of [true, false]) {
    let delivered;
    const handler = createPasswordResetHandler({
      generateLink: async () => {
        if (!exists) throw new Error("account missing");
        return "secret-action-link";
      },
      deliver: async (_email, link) => { delivered = link; },
      logger: { error() {} },
    });
    const res = responseRecorder();
    await handler({ body: { email: " User@Example.edu " } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, genericResponse);
    assert.equal(JSON.stringify(res.body).includes("secret-action-link"), false);
    assert.equal(delivered, exists ? "secret-action-link" : undefined);
  }
});

test("account role and field policies reject privilege escalation and mass assignment", () => {
  assert.equal(canAssignRole("Admin", "Student"), true);
  assert.equal(canAssignRole("Admin", "Super Admin"), false);
  assert.equal(canAssignRole("Super Admin", "Super Admin"), true);
  assert.deepEqual(pickEditableUserFields({ displayName: "A", role: "Student", uid: "attacker", isSuperAdmin: true }), {
    displayName: "A", role: "Student",
  });
});

test("role guard denies teachers on the backup capability and ownership is UID-bound", () => {
  const guard = requireRole(["Super Admin"]);
  let nextCalled = false;
  const res = responseRecorder();
  guard({ user: { uid: "teacher-1", role: "Teacher" } }, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
  assert.equal(isOwner({ user: { uid: "student-1" } }, "student-1"), true);
  assert.equal(isOwner({ user: { uid: "student-1" } }, "student-2"), false);
});

test("request sanitizer removes dangerous keys and control characters from nested input", () => {
  const req = { body: { safe: "a\u0000b", "$where": "bad", nested: { "x.y": 1, ok: "yes\u0007" } }, query: { "$gt": "x", q: "ok" }, params: { id: "one\u0000two" } };
  let next = false;
  requestSanitizer(req, {}, () => { next = true; });
  assert.equal(next, true);
  assert.deepEqual(req.body, { safe: "ab", nested: { ok: "yes" } });
  assert.deepEqual(req.query, { q: "ok" });
  assert.deepEqual(req.params, { id: "onetwo" });
});

test("error handler does not return stack traces or log exception secrets", () => {
  const oldError = console.error; const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const res = responseRecorder();
    errorHandler(Object.assign(new Error("private-secret"), { status: 500 }), { method: "POST", originalUrl: "/private", requestId: "r1" }, res, assert.fail);
    assert.equal(res.statusCode, 500);
    assert.equal(JSON.stringify(res.body).includes("private-secret"), false);
    assert.equal(JSON.stringify(res.body).includes("stack"), false);
    assert.equal(JSON.stringify(logged).includes("private-secret"), false);
  } finally { console.error = oldError; }
});

test("security headers include browser protections and HSTS only for HTTPS", () => {
  const run = (req) => {
    const res = { headers: {}, set(values) { Object.assign(this.headers, values); } };
    let next = false;
    securityHeaders(req, res, () => { next = true; });
    assert.equal(next, true);
    return res.headers;
  };
  const secure = run({ secure: true, headers: {} });
  assert.equal(secure["X-Content-Type-Options"], "nosniff");
  assert.equal(secure["X-Frame-Options"], "DENY");
  assert.match(secure["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.match(secure["Strict-Transport-Security"], /max-age=31536000/);
  assert.equal(run({ secure: false, headers: {} })["Strict-Transport-Security"], undefined);
});
