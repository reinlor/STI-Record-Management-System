"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const express = require("express");

function loadRoute(relative, mocks = {}) {
  const filename = path.resolve(__dirname, "../..", relative);
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name === "../../../middleware/secureUpload") return { makeSecureUpload: () => () => (_req, _res, next) => next() };
    return original.call(this, name, parent, main);
  };
  try { delete require.cache[filename]; return require(filename); }
  finally { Module._load = original; }
}

async function withRouter(router, role, method, url, body, uid = "student-1") {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { uid, role }; next(); });
  app.use(router);
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const result = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: result.status, body: await result.json().catch(() => null) };
  } finally { await new Promise((resolve) => server.close(resolve)); }
}

test("firebase config route does not log environment variables", async () => {
  const route = loadRoute("firestore/main/routes/firebaseClientConfigRoute.js");
  const oldLog = console.log; let calls = 0; console.log = () => { calls++; };
  try {
    const result = await withRouter(route, "Student", "GET", "/config");
    assert.equal(result.status, 200);
    assert.equal(calls, 0);
  } finally { console.log = oldLog; }
});

test("assessment version route blocks Students and validates guidance writes", async () => {
  const route = loadRoute("firestore/main/routes/assessmentVersionHistoryRoute.js", { "../controller/assessmentVersionHistoryController": {
    addVersion: (_req, res) => res.status(201).json({ ok: true }),
  } });
  assert.equal((await withRouter(route, "Student", "POST", "/add", { version: "v1" })).status, 403);
  assert.equal((await withRouter(route, "Admin", "POST", "/add", { version: "v1" })).status, 201);
});

test("referral employee reads require Teacher or guidance and Teachers are owner scoped", async () => {
  const route = loadRoute("firestore/main/routes/referralRoute.js", {
    "../controller/referralController": Object.fromEntries(["addReferral", "updateReferral", "getAllReferral", "getReferral", "getReferralById", "cancelReferral", "followUpReferral"].map((name) => [name, (_req, res) => res.json({ ok: true })])),
  });
  assert.equal((await withRouter(route, "Student", "GET", "/get/employee/other")).status, 403);
  assert.equal((await withRouter(route, "Teacher", "GET", "/get/employee/other")).status, 403);
  assert.equal((await withRouter(route, "Teacher", "GET", "/get/employee/student-1")).status, 200);
  assert.equal((await withRouter(route, "Admin", "GET", "/get/employee/other")).status, 200);
});

test("upload router denies Students and permits guidance users", async () => {
  const noop = (_req, res) => res.json({ ok: true });
  const route = loadRoute("firestore/main/routes/uploadRoute.js", { "../controller/uploadController.js": { uploadImage: noop, uploadImages: noop, getAllImages: noop, deleteImage: noop } });
  assert.equal((await withRouter(route, "Student", "GET", "/getImages")).status, 403);
  assert.equal((await withRouter(route, "Admin", "GET", "/getImages")).status, 200);
});

test("student survey listing hides drafts and direct draft reads return unavailable", async () => {
  const db = { doc: () => ({ get: async () => ({ id: "assessmentForm", exists: true, data: () => ({ surveys: { open: { isReleased: true }, draft: { isReleased: false } } }) }) }) };
  const route = loadRoute("firestore/main/routes/assessmentExamRoute.js", {
    "../controller/assessmentExamController": {
      getAllSurveys: async (req, res) => { const surveys = (await db.doc().get()).data().surveys; return res.json({ surveys: req.user.role === "Student" ? Object.fromEntries(Object.entries(surveys).filter(([, s]) => s.isReleased)) : surveys }); },
      getSurveyByName: async (req, res) => { const survey = (await db.doc().get()).data().surveys[req.params.surveyName]; if (req.user.role === "Student" && !survey?.isReleased) return res.status(404).json({ error: "Survey unavailable" }); return res.json(survey); },
      ...Object.fromEntries(["createSurvey", "deleteSurvey", "toggleReleaseSurvey", "addAssessmentExam", "updateSurvey", "deleteAssessmentExamQuestion", "updateAssessmentExamCategory", "addLikertTheme", "getLikertTheme", "updateLikertTheme", "editLikertTheme", "deleteLikertTheme", "getQuestionDatabank"].map((name) => [name, (_req, res) => res.json({})])),
    },
  });
  const all = await withRouter(route, "Student", "GET", "/survey/getAll");
  assert.deepEqual(Object.keys(all.body.surveys), ["open"]);
  assert.equal((await withRouter(route, "Student", "GET", "/survey/get/draft")).status, 404);
  assert.equal((await withRouter(route, "Admin", "GET", "/survey/get/draft")).status, 200);
});

test("Gemini endpoint requires guidance and rejects unknown or oversized payloads", async () => {
  const oldLoad = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "axios") return { post: async () => ({ data: { candidates: [{ content: { parts: [{ text: "ok" }] } }] } }) };
    return oldLoad.call(this, name, parent, main);
  };
  let route;
  try { route = loadRoute("modules/gemini-api-controller/apiController.js"); }
  finally { Module._load = oldLoad; }
  assert.equal((await withRouter(route, "Student", "POST", "/interpret", { question: "Q", stats: { Yes: 50 } })).status, 403);
  assert.equal((await withRouter(route, "Admin", "POST", "/interpret", { question: "Q", stats: { Yes: 50 }, pii: "x" })).status, 400);
  assert.equal((await withRouter(route, "Admin", "POST", "/interpret", { question: "Q".repeat(9000), stats: { Yes: 50 } })).status, 400);
  assert.equal((await withRouter(route, "Admin", "POST", "/interpret", { question: "Q", stats: { Yes: 50 } })).status, 200);
});

test("Student incident submissions are identity-bound while guidance keeps read access", async () => {
  const handlers = { addIncident: (_req, res) => res.status(201).json({ ok: true }), getAllIncident: (_req, res) => res.json([]), getIncidentByID: (_req, res) => res.json([]), updateIncident: (_req, res) => res.json({}) };
  const route = loadRoute("firestore/main/routes/incidentReportRoute.js", { "../controller/incidentReportController.js": handlers });
  assert.equal((await withRouter(route, "Student", "POST", "/add", { sid: "other" })).status, 403);
  assert.equal((await withRouter(route, "Student", "POST", "/add", { sid: "student-1" })).status, 201);
  assert.equal((await withRouter(route, "Student", "GET", "/getAll")).status, 403);
  assert.equal((await withRouter(route, "Admin", "GET", "/getAll")).status, 200);
});

test("Student profile update permits only UI self-profile allowlist and guidance still manages records", async () => {
  const controller = Object.fromEntries(["addStudent", "getStudents", "updateStudent", "getStudent", "getActiveStudent", "getArchivedStudent", "archiveStudent", "restoreStudent", "searchStudent", "checkStudentNumber", "checkEmail"].map((name) => [name, (_req, res) => res.json({ ok: true })]));
  const route = loadRoute("firestore/main/routes/studentRoute.js", { "../controller/studentController.js": controller });
  assert.equal((await withRouter(route, "Student", "PUT", "/update/student-1", { interests: { hobbies: ["reading"] } })).status, 200);
  assert.equal((await withRouter(route, "Student", "PUT", "/update/student-1", { isArchived: true })).status, 403);
  assert.equal((await withRouter(route, "Student", "PUT", "/update/other", { interests: { hobbies: [] } })).status, 403);
  assert.equal((await withRouter(route, "Admin", "PUT", "/update/other", { isArchived: true })).status, 200);
  assert.equal((await withRouter(route, "Student", "GET", "/get/student-1")).status, 200);
  assert.equal((await withRouter(route, "Student", "GET", "/")).status, 403);
});

test("Student can read only the wellness content endpoint, not mutate content", async () => {
  const names = ["addAnnouncement", "addProgram", "addStrand", "changeWellnessLink", "getProgram", "getStrand", "getWellnessLink", "getAnnouncement", "addCollegeStudentHandbook", "getCollegeStudentHandbook", "addShsStudentHandbook", "getShsStudentHandbook", "getViolations", "getSchoolPeriod", "addViolationCategory", "updateViolationCategory", "updateSchoolPeriod", "getAllContent", "getAllOffenses", "deleteViolationCategory", "updateProgram", "deleteProgram", "updateStrand", "deleteStrand", "deleteAnnouncement", "updateAnnouncement"];
  const handlers = Object.fromEntries(names.map((name) => [name, (_req, res) => res.json({ ok: true })]));
  const route = loadRoute("firestore/main/routes/contentManagementRoute.js", { "../controller/contentManagementController.js": handlers });
  assert.equal((await withRouter(route, "Student", "GET", "/wellness/get")).status, 200);
  assert.equal((await withRouter(route, "Student", "PUT", "/wellness/change", { link: "x" })).status, 403);
  assert.equal((await withRouter(route, "Student", "GET", "/program/get")).status, 403);
});

test("student-case and counseling routes block Students; teacher mutations remain guidance-only", async () => {
  const stub = (_req, res) => res.json({ ok: true });
  const cases = loadRoute("firestore/main/routes/studentCasesRoute.js", { "../controller/studentCasesController": { addViolation: stub, deleteViolation: stub, getAllViolations: stub, getViolations: stub, updateViolation: stub } });
  assert.equal((await withRouter(cases, "Student", "GET", "/")).status, 403);
  assert.equal((await withRouter(cases, "Admin", "GET", "/")).status, 200);
  const counseling = loadRoute("firestore/main/routes/counselingRoute.js", { "../controller/counselingController": { addCounseling: stub, getAllCounseling: stub, deleteCounseling: stub, getCounselings: stub, updateCounseling: stub } });
  assert.equal((await withRouter(counseling, "Teacher", "POST", "/add", {})).status, 403);
  assert.equal((await withRouter(counseling, "Disciplinary", "POST", "/add", {})).status, 200);
  const teacher = loadRoute("firestore/main/routes/teacherRoute.js", { "../controller/teacherController": { addTeacher: stub, updateTeacher: stub, getTeachers: stub, getTeacherByID: stub } });
  assert.equal((await withRouter(teacher, "Teacher", "PUT", "/update/student-1", {})).status, 403);
  assert.equal((await withRouter(teacher, "Teacher", "GET", "/student-1")).status, 200);
});

test("teacher self-read accepts decoded UID variants while list and mutations remain guidance-only", async () => {
  const handler = (_req, res) => res.json({ ok: true });
  const route = loadRoute("firestore/main/routes/teacherRoute.js", { "../controller/teacherController": { addTeacher: handler, updateTeacher: handler, getTeachers: handler, getTeacherByID: handler } });
  assert.equal((await withRouter(route, "Teacher", "GET", "/student-1", undefined, "student-1")).status, 200);
  assert.equal((await withRouter(route, "Teacher", "GET", "/%73tudent-1/", undefined, "student-1")).status, 200);
  assert.equal((await withRouter(route, "Teacher", "GET", "/other", undefined, "student-1")).status, 403);
  assert.equal((await withRouter(route, "Teacher", "GET", "/", undefined, "student-1")).status, 403);
  assert.equal((await withRouter(route, "Teacher", "PUT", "/update/student-1", {}, "student-1")).status, 403);
  assert.equal((await withRouter(route, "Teacher", "GET", "/%E0%A4%A", undefined, "student-1")).status, 400);
});

test("dashboard today counts accept timeCreated on ongoing cases", async () => {
  const now = new Date();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9)).toISOString();
  const snap = (docs = []) => ({ docs, size: docs.length });
  const route = loadRoute("firestore/main/routes/chartDataRoute.js", {
    "../models/chartDataModel": { getChartDataCollection: () => ({ get: async () => snap() }) },
    "../models/studentModel": { getStudentCollection: () => ({ get: async () => snap() }) },
    "../models/studentCasesModel": { getViolationsCollection: () => ({ get: async () => snap([{ data: () => ({ status: "On-going", timeCreated: day }) }]) }) },
    "../models/slipModel": { getAbsentSlipsCollection: () => ({ where: () => ({ get: async () => snap() }) }) },
    "../models/incidentReportModel": { getIncidentReportCollection: () => ({ where: () => ({ get: async () => snap() }) }) },
    "../models/referralModel": { getReferralFormCollection: () => ({ where: () => ({ get: async () => snap() }) }) },
  });
  const result = await withRouter(route, "Admin", "GET", "/counters");
  assert.equal(result.status, 200);
  assert.equal(result.body.today.onGoingCases, 1);
});

test("studentRoute enforces explicit per-route authorization matrix including encoded and trailing-slash variants", async () => {
  const controller = Object.fromEntries(
    ["addStudent", "getStudents", "updateStudent", "getStudent", "getActiveStudent", "getArchivedStudent", "archiveStudent", "restoreStudent", "searchStudent", "checkStudentNumber", "checkEmail"]
      .map((name) => [name, (_req, res) => res.json({ ok: name })])
  );
  const route = loadRoute("firestore/main/routes/studentRoute.js", { "../controller/studentController.js": controller });
  const roles = ["Student", "Teacher", "Admin", "Super Admin"];
  const selfPayload = { interests: { hobbies: ["chess"] } };
  const matrix = [
    // List / search / lifecycle / check routes — guidance only
    ["GET", "/", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/active", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/active/", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/archived", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/archived/", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/search?name=al", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/search/?name=al", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/check/studentNumber/2026-0001", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/check/studentNumber/2026%2D0001/", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/check/email?email=a@b.edu", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/check/email/?email=a@b.edu", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["POST", "/create", { sid: "s-new" }, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["POST", "/create/", { sid: "s-new" }, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/archiveData/student-1", {}, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/archiveData/student%2D1/", {}, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/restoreData/student-1", {}, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/restoreData/student%2D1/", {}, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],

    // Self-read routes (guidance or owning student)
    ["GET", "/get/student-1", undefined, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/student-1/", undefined, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/student%2D1", undefined, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/student%2D1/", undefined, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/other", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/student%2D2", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["GET", "/get/%2e%2e%2fother", undefined, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],

    // Self-update routes (guidance or owning student with allowlisted fields)
    ["PUT", "/update/student-1", selfPayload, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student-1/", selfPayload, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student%2D1", selfPayload, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student%2D1/", selfPayload, { Student: 200, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student-1", { isArchived: true }, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student%2D1/", { studentProfile: { firstName: "Tamper" } }, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/other", selfPayload, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
    ["PUT", "/update/student%2D2", selfPayload, { Student: 403, Teacher: 403, Admin: 200, "Super Admin": 200 }],
  ];

  for (const [method, url, body, expectedByRole] of matrix) {
    for (const role of roles) {
      const result = await withRouter(route, role, method, url, body);
      assert.equal(result.status, expectedByRole[role], `${role} ${method} ${url}`);
    }
  }
});
