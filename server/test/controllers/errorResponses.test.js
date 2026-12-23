"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

function createRecorder() {
  const headers = new Map();
  return {
    statusCode: 200,
    body: null,
    headers,
    headersSent: false,
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), value);
    },
    getHeader(name) {
      return headers.get(String(name).toLowerCase());
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      this.headersSent = true;
      return this;
    },
    send(body) {
      this.body = body;
      this.headersSent = true;
      return this;
    },
  };
}

function loadWithMocks(relative, mocks) {
  const filename = path.resolve(__dirname, "../..", relative);
  const original = Module._load;
  Module._load = function (name, parent, main) {
    return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, parent, main);
  };
  try {
    delete require.cache[filename];
    return require(filename);
  } finally {
    Module._load = original;
  }
}

function makeMissingCollection() {
  return {
    get: async () => ({ empty: true, docs: [] }),
    where: () => ({ get: async () => ({ empty: true, docs: [] }) }),
    doc: () => ({ get: async () => ({ exists: false }) }),
  };
}

function makeFailingCollection(error) {
  return {
    get: async () => { throw error; },
    where: () => ({ get: async () => { throw error; } }),
    doc: () => ({ get: async () => { throw error; } }),
  };
}

function loadSlipController(collection) {
  return loadWithMocks("firestore/main/controller/slipController.js", {
    "firebase-admin/firestore": { Timestamp: { fromDate: (value) => value } },
    "firebase-admin": { firestore: { FieldValue: { serverTimestamp: () => "now" } } },
    "../../../config/cloudinary.js": { uploader: { destroy: async () => {} } },
    "../models/slipModel": { getAbsentSlipsCollection: () => collection, getIncidentReportCollection: () => collection },
    "../models/incidentReportModel": { getIncidentReportCollection: () => collection },
    "../models/chartDataModel": { getChartDataCollection: () => collection },
    "../models/notificationModel.js": { getNotificationCollection: () => collection },
    "../models/contentManagementModel.js": { getContentManagementCollection: () => collection },
  });
}

function loadReferralController(collection) {
  return loadWithMocks("firestore/main/controller/referralController.js", {
    "firebase-admin/firestore": { Timestamp: { fromDate: (value) => value }, FieldValue: {} },
    "firebase-admin": { firestore: { FieldValue: { serverTimestamp: () => "now" } } },
    "../models/referralModel": { getReferralFormCollection: () => collection },
    "../models/chartDataModel": { getChartDataCollection: () => collection },
    "../models/notificationModel": { getNotificationCollection: () => collection },
    "../models/contentManagementModel": { getContentManagementCollection: () => collection },
  });
}

function assertSanitized503(res, secretMessage, logged) {
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, 503);
  assert.equal(typeof res.body.requestId, "string");
  assert.ok(res.body.requestId.length > 0);
  assert.equal(res.getHeader("X-Request-Id"), res.body.requestId);
  assert.equal(JSON.stringify(res.body).includes(secretMessage), false);
  assert.equal(JSON.stringify(logged).includes(secretMessage), false);
  assert.equal(res.body.error, "The database is temporarily unavailable. Please try again shortly.");
}

test("slipController returns 404 for missing records and sanitized 503 with requestId for DB errors", async () => {
  const missing = loadSlipController(makeMissingCollection());
  const missingCases = [
    ["getAllAbsentSlip", { user: { uid: "a1", role: "Admin" }, params: {} }],
    ["getAbsentSlip", { user: { uid: "a1", role: "Admin" }, params: { sid: "s-missing" } }],
    ["getAllSlips", { user: { uid: "a1", role: "Admin" }, params: {} }],
    ["getAllSlipsById", { user: { uid: "a1", role: "Admin" }, params: { sid: "s-missing" } }],
    ["updateSlipStatus", { user: { uid: "a1", role: "Admin" }, params: { slipType: "Absent Slip", slipId: "s-missing" }, body: { status: "Denied", remarks: "No" } }],
    ["cancelRequestSlip", { user: { uid: "a1", role: "Admin" }, params: { slipType: "Absent Slip", slipId: "s-missing" } }],
    ["followUpSlip", { user: { uid: "s1", role: "Student" }, params: { slipType: "Absent Slip", slipId: "s-missing" }, body: { studentName: "Stu" } }],
  ];
  for (const [fnName, req] of missingCases) {
    const res = createRecorder();
    await missing[fnName](req, res);
    assert.equal(res.statusCode, 404, `slipController.${fnName} missing doc`);
  }

  const secret = "firestore-slip-secret-dsn";
  const dbError = Object.assign(new Error(secret), { code: "unavailable" });
  const failing = loadSlipController(makeFailingCollection(dbError));
  const oldError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    for (const [fnName, req] of missingCases) {
      logged.length = 0;
      const res = createRecorder();
      await failing[fnName]({ ...req, headers: {} }, res);
      assertSanitized503(res, secret, logged);
      assert.deepEqual(logged[0][1], { name: "Error", code: "unavailable", requestId: res.body.requestId });
    }
  } finally {
    console.error = oldError;
  }
});

test("referralController returns 404 for missing records and sanitized 503 with requestId for DB errors", async () => {
  const missing = loadReferralController(makeMissingCollection());
  const missingCases = [
    ["getAllReferral", { user: { uid: "a1", role: "Admin" }, params: {} }],
    ["getReferral", { user: { uid: "a1", role: "Admin" }, params: { id: "r-missing" } }],
    ["getReferralById", { user: { uid: "a1", role: "Admin" }, params: { employeeID: "t-missing" } }],
    ["updateReferral", { user: { uid: "a1", role: "Admin" }, params: { id: "r-missing" }, body: { status: "Resolved" } }],
    ["cancelReferral", { user: { uid: "a1", role: "Admin" }, params: { referralId: "r-missing" } }],
    ["followUpReferral", { user: { uid: "t1", role: "Teacher" }, params: { referralId: "r-missing" } }],
  ];
  for (const [fnName, req] of missingCases) {
    const res = createRecorder();
    await missing[fnName](req, res);
    assert.equal(res.statusCode, 404, `referralController.${fnName} missing doc`);
  }

  const secret = "firestore-referral-secret-dsn";
  const dbError = new Error(secret);
  const failing = loadReferralController(makeFailingCollection(dbError));
  const oldError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    for (const [fnName, req] of missingCases) {
      logged.length = 0;
      const res = createRecorder();
      await failing[fnName]({ ...req, requestId: `req-${fnName}` }, res);
      assertSanitized503(res, secret, logged);
      assert.equal(res.body.requestId, `req-${fnName}`);
      assert.deepEqual(logged[0][1], { name: "Error", code: undefined, requestId: `req-${fnName}` });
    }
  } finally {
    console.error = oldError;
  }
});
