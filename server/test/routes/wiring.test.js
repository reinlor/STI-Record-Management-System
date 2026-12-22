"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { requireGuidanceRole, requireBackupRole, requireAccountManagement } = require("../../middleware/rbac");
const { response, request } = require("../helpers/fakes");

test("sensitive route groups are mounted behind auth and the expected role/upload layer", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../index.js"), "utf8");
  const checks = [
    [/app\.use\("\/student", apiLimiter, authMiddleware, studentRoute\)/, "/student auth"],
    [/app\.use\("\/user", authLimiter, userRoute\)/, "/user router auth"],
    [/app\.use\("\/slip", apiLimiter, authMiddleware, slipRoute\)/, "/slip auth"],
    [/app\.use\("\/referral", apiLimiter, authMiddleware, referralRouter\)/, "/referral auth"],
    [/app\.use\("\/cases", apiLimiter, authMiddleware, studentCaseRoute\)/, "/cases auth"],
    [/app\.use\("\/email", authMiddleware, requireGuidanceRole,/, "/email auth and guidance role"],
    [/safeUseRoute\("\/generate", authMiddleware, requireGuidanceRole,/, "/generate auth and guidance role"],
    [/safeUseRoute\("\/api\/restore", authMiddleware, requireBackupRole,/, "/api/restore auth and backup role"],
    [/safeUseRoute\("\/backup", authMiddleware, requireBackupRole,/, "/backup auth and backup role"],
    [/safeUseRoute\("\/notifications\/self", authMiddleware,/, "/notifications/self auth"],
    [/safeUseRoute\("\/notifications", authMiddleware, requireGuidanceRole,/, "/notifications guidance role"],
    [/safeUseRoute\("\/upload", authMiddleware,/, "upload auth"],
  ];
  for (const [pattern, label] of checks) assert.match(source, pattern, label);
  for (const filename of ["studentRoute.js", "studentCasesRoute.js", "slipRoute.js", "uploadRoute.js"]) {
    const routeSource = fs.readFileSync(path.resolve(__dirname, `../../firestore/main/routes/${filename}`), "utf8");
    assert.match(routeSource, /makeSecureUpload/, `${filename} uses secureUpload`);
  }
});

test("user audit log has a guidance-role guard and teacher/student are excluded", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/userRoute.js"), "utf8");
  assert.match(source, /router\.get\("\/audit-log", requireGuidanceRole, getAuditLog\)/);
  const rbac = fs.readFileSync(path.resolve(__dirname, "../../middleware/rbac.js"), "utf8");
  assert.match(rbac, /const guidanceRoles = \["Admin", "Disciplinary", "Super Admin"\]/);
});

test("user CRUD routes require authentication and account-management role", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/userRoute.js"), "utf8");
  assert.match(source, /router\.use\(authMiddleware\)/);
  for (const route of [
    /router\.get\("\/", requireAccountManagement, getUsers\)/,
    /router\.get\("\/get\/:id", requireAccountManagement, getUserByID\)/,
    /router\.post\("\/create", requireAccountManagement, addUser\)/,
    /router\.delete\("\/:id", requireAccountManagement, deleteUser\)/,
    /router\.put\("\/update\/:uid", requireAccountManagement, updateUser\)/,
  ]) assert.match(source, route);

  // The shared auth and role layers used by these routes preserve 401/403 semantics.
  for (const routeName of ["list", "create", "update", "delete"]) {
    const unauthenticated = response();
    requireAccountManagement(request(), unauthenticated, () => assert.fail(`${routeName} must reject missing identity`));
    assert.equal(unauthenticated.statusCode, 401, `${routeName} rejects unauthenticated requests`);

    const nonAdmin = response();
    requireAccountManagement(request({ user: { uid: "student-1", role: "Student" } }), nonAdmin,
      () => assert.fail(`${routeName} must reject non-admin identity`));
    assert.equal(nonAdmin.statusCode, 403, `${routeName} rejects non-admin requests`);
  }
});

test("login profile route is authenticated and self-scoped while user CRUD keeps both guards", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/userRoute.js"), "utf8");
  const index = fs.readFileSync(path.resolve(__dirname, "../../index.js"), "utf8");
  assert.match(source, /router\.post\("\/authenticate", authenticateUser\)/);
  assert.match(source, /router\.use\(authMiddleware\)/);
  assert.match(source, /router\.get\("\/me", getSessionUser\)/);
  assert.match(index, /methods: \["GET", "POST", "PUT", "DELETE", "OPTIONS"\]/);
  assert.match(index, /allowedHeaders: \["Content-Type", "Authorization"\]/);
  assert.match(index, /credentials: true/);
  assert.ok(index.indexOf("app.use(cors(corsOptions))") < index.indexOf('app.use("\/user", authLimiter, userRoute)'));
  for (const route of [
    /router\.get\("\//,
    /router\.get\("\/get\/:id", requireAccountManagement, getUserByID\)/,
    /router\.post\("\/create", requireAccountManagement, addUser\)/,
    /router\.delete\("\/:id", requireAccountManagement, deleteUser\)/,
    /router\.put\("\/update\/:uid", requireAccountManagement, updateUser\)/,
  ]) assert.match(source, route);
});

test("sensitive secondary route groups have their expected guards and uploads", () => {
  const index = fs.readFileSync(path.resolve(__dirname, "../../index.js"), "utf8");
  assert.match(index, /app\.use\("\/photo-to-text", apiLimiter, authMiddleware,/);
  assert.match(index, /safeUseRoute\("\/bulk-upload", authMiddleware, requireGuidanceRole,/);
  assert.match(index, /safeUseRoute\("\/incidentReport", authMiddleware, apiLimiter, incidentReportRoute\)/);
  assert.match(index, /safeUseRoute\("\/content", authMiddleware, apiLimiter, contentManagementRoute\)/);
  const incident = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/incidentReportRoute.js"), "utf8");
  assert.match(incident, /router\.post\("\/add", requireStudent, upload\("attachments"\)/);
  assert.match(incident, /router\.get\('\/getAll', requireGuidanceRole/);
  const content = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/contentManagementRoute.js"), "utf8");
  assert.match(content, /req\.path === "\/wellness\/get" && req\.user\?\.role === "Student"/);
  const version = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/assessmentVersionHistoryRoute.js"), "utf8");
  assert.match(version, /router\.post\("\/add", requireGuidanceRole, addVersion\)/);
  const upload = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/uploadRoute.js"), "utf8");
  assert.match(upload, /router\.use\(requireGuidanceRole\)/);
  const referral = fs.readFileSync(path.resolve(__dirname, "../../firestore/main/routes/referralRoute.js"), "utf8");
  assert.match(referral, /requireRole\(\["Teacher", "Admin", "Disciplinary", "Super Admin"\]\)/);
});

test("exported guidance and backup guards enforce their own role sets", () => {
  for (const [middleware, roles] of [[requireGuidanceRole, ["Admin", "Disciplinary", "Super Admin"]], [requireBackupRole, ["Super Admin"]]]) {
    const res = response(); let nextCalled = false;
    middleware(request(), res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
    for (const role of ["Teacher", "Student"]) {
      const denied = response();
      middleware(request({ user: { uid: "u", role } }), denied, () => assert.fail("disallowed role must not pass"));
      assert.equal(denied.statusCode, 403);
    }
    for (const role of roles) {
      let allowed = false;
      middleware(request({ user: { uid: "u", role } }), response(), () => { allowed = true; });
      assert.equal(allowed, true);
    }
  }
});
