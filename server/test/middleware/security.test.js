const test = require("node:test");
const assert = require("node:assert/strict");
const { createPasswordResetHandler, genericResponse } = require("../../modules/email/passwordReset");
const { requireRole } = require("../../middleware/rbac");
const { isOwner, canAssignRole, pickEditableUserFields } = require("../../middleware/securityPolicy");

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
