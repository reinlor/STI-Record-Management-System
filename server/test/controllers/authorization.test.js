"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request } = require("../helpers/fakes");

function loadWithMocks(relative, mocks) {
  const filename = path.resolve(__dirname, "../..", relative);
  const original = Module._load;
  Module._load = function (name, parent, main) { return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, parent, main); };
  try { delete require.cache[filename]; return require(filename); }
  finally { Module._load = original; }
}

test("assessment survey controller returns only released surveys to Students", async () => {
  const surveys = { released: { isReleased: true }, draft: { isReleased: false } };
  const collection = { doc: () => ({ get: async () => ({ id: "assessmentForm", exists: true, data: () => ({ surveys }) }) }) };
  const controller = loadWithMocks("firestore/main/controller/assessmentExamController.js", {
    "../models/assessmentExamModel": { getAssessmentExamCollection: () => collection },
    "../models/contentManagementModel": { getContentManagementCollection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) },
    "firebase-admin": { firestore: { FieldValue: { arrayUnion: (value) => value } } },
    "firebase-admin/firestore": { Timestamp: { fromDate: (value) => value } },
  });
  const list = response();
  await controller.getAllSurveys(request({ user: { role: "Student" } }), list);
  assert.deepEqual(Object.keys(list.body.surveys), ["released"]);
  const draft = response();
  await controller.getSurveyByName(request({ user: { role: "Student" }, params: { surveyName: "draft" } }), draft);
  assert.equal(draft.statusCode, 404);
  const guidance = response();
  await controller.getSurveyByName(request({ user: { role: "Admin" }, params: { surveyName: "draft" } }), guidance);
  assert.equal(guidance.statusCode, 200);
});

test("assessment version controller rejects unknown fields and writes only validated values", async () => {
  let stored;
  const controller = loadWithMocks("firestore/main/controller/assessmentVersionHistoryController.js", {
    "../models/assessmentVersionHistory.model": { getAssessmentVersionCollection: () => ({ add: async (value) => { stored = value; return { id: "generated-id" }; } }) },
  });
  const rejected = response();
  await controller.addVersion(request({ body: { version: "v1", isSuperAdmin: true } }), rejected);
  assert.equal(rejected.statusCode, 400);
  const missing = response();
  await controller.addVersion(request({ body: undefined }), missing);
  assert.equal(missing.statusCode, 400);
  const accepted = response();
  await controller.addVersion(request({ body: { version: "v1", description: "release", changes: ["new form"], uid: "bad" } }), accepted);
  assert.equal(accepted.statusCode, 400);
  const valid = response();
  await controller.addVersion(request({ body: { version: "v1", description: "release", changes: ["new form"] } }), valid);
  assert.equal(valid.statusCode, 201);
  assert.deepEqual(Object.keys(stored).sort(), ["changes", "createdAt", "description", "version"]);
});

test("student incident controller derives owner UID and ignores non-allowed fields", async () => {
  let stored;
  const emptyDoc = { get: async () => ({ exists: false }), set: async (value) => { stored = value; } };
  const collection = { doc: () => emptyDoc };
  const noopCollection = { doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }), set: async () => {} }) };
  const controller = loadWithMocks("firestore/main/controller/incidentReportController.js", {
    "../models/incidentReportModel": { getIncidentReportCollection: () => collection },
    "../models/chartDataModel": { getChartDataCollection: () => noopCollection },
    "../models/notificationModel.js": { getNotificationCollection: () => noopCollection },
    "../models/contentManagementModel.js": { getContentManagementCollection: () => noopCollection },
    "../models/userModel": { getUserCollection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ displayName: "Trusted Student", email: "trusted@example.edu" }) }) }) }) },
    "../../../config/cloudinary.js": { uploader: { upload: async () => ({ secure_url: "https://cdn.example/file", public_id: "file" }), destroy: async () => {} } },
    "firebase-admin/firestore": { FieldValue: {}, Timestamp: { fromDate: (value) => value } },
  });
  const res = response();
  await controller.addIncident(request({
    user: { uid: "student-1", role: "Student" }, files: [{ path: "file" }],
    body: { sid: "student-1", name: "Spoofed Student", program: "BS", section: "A", email: "spoof@example.edu", typeOfSlip: "Incident", dateOfIncident: "2026-01-01", incidentTime: "10:00", locationOfIncident: "Hall", personInvolved: "Unknown", narrativeReport: "Report", actionTaken: "None", remarks: "No remarks", status: "Approved", role: "Admin", processedBy: "spoof", extra: "discard" },
  }), res);
  assert.equal(res.statusCode, 201);
  assert.equal(stored.sid, "student-1");
  assert.equal(stored.name, "Trusted Student");
  assert.equal(stored.email, "trusted@example.edu");
  assert.equal(stored.status, "Pending");
  assert.equal(stored.role, undefined);
  assert.equal(stored.processedBy, undefined);
  assert.equal(stored.extra, undefined);
});

test("slip and referral controller mutations enforce Teacher ownership", async () => {
  const makeRecordCollection = (ownerField, ownerId) => {
    const data = { sid: ownerField === "sid" ? ownerId : "student", employeeID: ownerField === "employeeID" ? ownerId : "teacher" };
    return { doc: () => ({ get: async () => ({ exists: true, data: () => data }), update: async () => { data.status = "Cancelled"; } }) };
  };
  const timestamp = { fromDate: (value) => value };
  const slip = loadWithMocks("firestore/main/controller/slipController.js", {
    "firebase-admin/firestore": { Timestamp: timestamp },
    "firebase-admin": { firestore: { FieldValue: { serverTimestamp: () => "now" } } },
    "../../../config/cloudinary.js": { uploader: {} },
    "../models/slipModel": { getAbsentSlipsCollection: () => makeRecordCollection("sid", "student"), getIncidentReportCollection: () => makeRecordCollection("sid", "student") },
    "../models/incidentReportModel": { getIncidentReportCollection: () => makeRecordCollection("sid", "student") },
    "../models/chartDataModel": { getChartDataCollection: () => ({}) },
    "../models/notificationModel.js": { getNotificationCollection: () => ({}) },
    "../models/contentManagementModel.js": { getContentManagementCollection: () => ({}) },
  });
  const deniedSlip = response();
  await slip.cancelRequestSlip(request({ user: { uid: "teacher-2", role: "Teacher" }, params: { slipType: "Absent Slip", slipId: "s1" } }), deniedSlip);
  assert.equal(deniedSlip.statusCode, 403);
  const ownSlip = response();
  await slip.cancelRequestSlip(request({ user: { uid: "student", role: "Student" }, params: { slipType: "Absent Slip", slipId: "s1" } }), ownSlip);
  assert.equal(ownSlip.statusCode, 200);

  const referral = loadWithMocks("firestore/main/controller/referralController.js", {
    "firebase-admin/firestore": { Timestamp: timestamp, FieldValue: {} },
    "firebase-admin": { firestore: { FieldValue: { serverTimestamp: () => "now" } } },
    "../models/referralModel": { getReferralFormCollection: () => makeRecordCollection("employeeID", "teacher-1") },
    "../models/chartDataModel": { getChartDataCollection: () => ({}) },
    "../models/notificationModel": { getNotificationCollection: () => ({}) },
    "../models/contentManagementModel": { getContentManagementCollection: () => ({}) },
  });
  const deniedReferral = response();
  await referral.cancelReferral(request({ user: { uid: "teacher-2", role: "Teacher" }, params: { referralId: "r1" } }), deniedReferral);
  assert.equal(deniedReferral.statusCode, 403);
  const ownReferral = response();
  await referral.cancelReferral(request({ user: { uid: "teacher-1", role: "Teacher" }, params: { referralId: "r1" } }), ownReferral);
  assert.equal(ownReferral.statusCode, 200);
});
