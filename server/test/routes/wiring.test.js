"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
