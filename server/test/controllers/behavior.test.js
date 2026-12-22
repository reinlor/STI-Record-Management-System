const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const { makeSecureUpload } = require("../../middleware/secureUpload");
const { createGetSummary } = require("../../modules/summary-generation/SummaryController");
const { createSendEmail } = require("../../modules/email/emailController");
const { createPasswordResetHandler, genericResponse } = require("../../modules/email/passwordReset");
const { createSubmitSurvey } = require("../../firestore/main/controller/surveyResponseController");
const Module = require("node:module");

function recorder() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

async function withUploadServer(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "secure-upload-"));
  const app = express();
  const upload = makeSecureUpload({
    storage: multer.diskStorage({ destination: directory, filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`) }),
    maxFileBytes: 8, maxFiles: 2, maxTotalBytes: 12, allowedExtensions: [".jpg"],
  });
  app.post("/one", upload("files"), (_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    await run(url, directory);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function formFile(name, type, bytes, field = "files") {
  const form = new FormData();
  form.append(field, new Blob([bytes], { type }), name);
  return form;
}

test("upload limits reject oversized and excessive file counts and remove disk temps", async () => {
  await withUploadServer(async (url, directory) => {
    const oversized = await fetch(`${url}/one`, { method: "POST", body: formFile("a.jpg", "image/jpeg", Buffer.alloc(9)) });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await fs.readdir(directory), []);

    const tooMany = new FormData();
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]);
    tooMany.append("files", new Blob([jpeg], { type: "image/jpeg" }), "a.jpg");
    tooMany.append("files", new Blob([jpeg], { type: "image/jpeg" }), "b.jpg");
    tooMany.append("files", new Blob([jpeg], { type: "image/jpeg" }), "c.jpg");
    const response = await fetch(`${url}/one`, { method: "POST", body: tooMany });
    assert.equal(response.status, 413);
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("upload rejects extension/MIME mismatch and spoofed binary content", async () => {
  await withUploadServer(async (url, directory) => {
    const wrongMime = await fetch(`${url}/one`, { method: "POST", body: formFile("fake.jpg", "text/plain", "hello") });
    assert.equal(wrongMime.status, 415);
    const spoofed = await fetch(`${url}/one`, { method: "POST", body: formFile("fake.jpg", "image/jpeg", "nope") });
    assert.equal(spoofed.status, 415);
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("upload rejects aggregate bytes above maxTotalBytes and cleans every temp file", async () => {
  await withUploadServer(async (url, directory) => {
    const form = new FormData();
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]);
    form.append("files", new Blob([Buffer.concat([jpeg, Buffer.alloc(3)])], { type: "image/jpeg" }), "a.jpg");
    form.append("files", new Blob([Buffer.concat([jpeg, Buffer.alloc(2)])], { type: "image/jpeg" }), "b.jpg");
    const response = await fetch(`${url}/one`, { method: "POST", body: form });
    assert.equal(response.status, 413);
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("valid upload is removed after successful response", async () => {
  await withUploadServer(async (url, directory) => {
    const validJpeg = Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]);
    const response = await fetch(`${url}/one`, { method: "POST", body: formFile("real.jpg", "image/jpeg", validJpeg) });
    assert.equal(response.status, 200);
    const deadline = Date.now() + 2000;
    while ((await fs.readdir(directory)).length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("summary sends only strict allowlisted aggregate fields and drops free-text PII and unknown keys", async () => {
  let outbound;
  const handler = createGetSummary(async (_url, body) => {
    outbound = body;
    return { data: { choices: [{ message: { content: '{"shortSummary":"ok","detailedSummary":"ok"}' } }] } };
  });

  // Pure PII and free-text payloads are completely dropped
  const piiRes = recorder();
  await handler({
    body: {
      allData: {
        studentName: "Alex Sample",
        email: "alex@example.com",
        sid: "1234567890",
        notes: "Call Alex Sample at 555-123-4567",
      },
      slipData: [{ address: "42 Sample St", detail: "alex@example.com" }],
    },
  }, piiRes);
  assert.equal(piiRes.statusCode, 200);
  const piiSent = outbound.messages[0].content;
  assert.equal(piiSent.includes("Alex Sample"), false);
  assert.equal(piiSent.includes("alex@example.com"), false);
  assert.equal(piiSent.includes("1234567890"), false);
  assert.equal(piiSent.includes("42 Sample St"), false);
  assert.equal(piiSent.includes('"notes"'), false);
  assert.equal(piiSent.includes('"detail"'), false);
  assert.equal(piiSent.includes("555-123-4567"), false);
  assert.match(piiSent, /Violations:\n\{\}\n\nRequests:\n\[\]/);

  // Adversarial nested unknown keys + PII inside allowed label/map keys are dropped while aggregates pass through
  const advRes = recorder();
  await handler({
    body: {
      allData: {
        schoolYear: "2025-2026",
        totalViolations: 12,
        counts: {
          Tardiness: 8,
          "Dress Code": 4,
          "alex@example.com": 1,
          "2026-123456": 2,
          "555-123-4567": 3,
        },
        nested: { secret: "top-secret-pii", narrativeReport: "Student met counselor" },
        freeText: "Confidential narrative",
      },
      slipData: [
        {
          sid: "2026-0001",
          name: "Taylor Private",
          type: "Absent Slip",
          status: "Pending",
          schoolYear: "2025-2026",
          date: "2026-01-15T08:00:00.000Z",
          reason: "Sensitive medical explanation",
          remarks: "Follow up by phone 0917-555-0199",
          extra: { email: "taylor@example.edu" },
        },
        {
          type: "Call 555-123-4567 immediately",
          status: "taylor@example.edu",
          schoolYear: "bad-year",
          date: "not-a-date",
        },
      ],
    },
  }, advRes);
  assert.equal(advRes.statusCode, 200);
  const advSent = outbound.messages[0].content;
  assert.match(advSent, /"totalViolations":12/);
  assert.match(advSent, /"Tardiness":8/);
  assert.match(advSent, /"Dress Code":4/);
  assert.match(advSent, /"type":"Absent Slip"/);
  assert.match(advSent, /"date":"2026-01-15"/);
  for (const forbidden of [
    "top-secret-pii",
    "Student met counselor",
    "Confidential narrative",
    "Taylor Private",
    "2026-0001",
    "Sensitive medical explanation",
    "0917-555-0199",
    "taylor@example.edu",
    "alex@example.com",
    "2026-123456",
    "555-123-4567",
    "not-a-date",
    "bad-year",
    "nested",
    "reason",
    "remarks",
  ]) {
    assert.equal(advSent.includes(forbidden), false, `must drop ${forbidden}`);
  }

  assert.equal((await (async () => { const bad = recorder(); await handler({ body: { allData: {}, slipData: {}, extra: "x" } }, bad); return bad; })()).statusCode, 400);
  const tooLarge = recorder();
  await handler({ body: { allData: { notes: "x".repeat(512 * 1024) }, slipData: [] } }, tooLarge);
  assert.equal(tooLarge.statusCode, 413);
  for (const content of ["null", "[]", "17"]) {
    const nonObject = createGetSummary(async () => ({ data: { choices: [{ message: { content } }] } }));
    const safe = recorder();
    await nonObject({ body: { allData: [], slipData: [] } }, safe);
    assert.deepEqual(safe.body, { shortSummary: "No summary generated.", detailedSummary: "" });
  }
  const oversizedMap = recorder();
  await handler({ body: { allData: { counts: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`Type ${i}`, i])) }, slipData: [] } }, oversizedMap);
  assert.equal(oversizedMap.statusCode, 413);
  const oversizedArray = recorder();
  await handler({ body: { allData: Array.from({ length: 10001 }, () => ({ type: "Tardy" })), slipData: [] } }, oversizedArray);
  assert.equal(oversizedArray.statusCode, 413);
});

test("email accepts fixed templates only; reset delivery uses generated internal link", async () => {
  let sent;
  const handler = createSendEmail(async (options) => { sent = options; });
  const res = recorder();
  await handler({ body: { to: "student@dasmarinas.sti.edu.ph", template: "requestStatus", name: "Student", recordType: "Absent Slip", status: "Approved", subject: "attacker", text: "relay" } }, res);
  assert.equal(res.statusCode, 400);
  const ok = recorder();
  await handler({ body: { to: "student@dasmarinas.sti.edu.ph", template: "requestStatus", name: "Student", recordType: "Absent Slip", status: "Approved" } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(sent.subject, "Your Absent Slip request has been Approved");
  for (const status of ["Denied", "Rejected"]) {
    const statusResponse = recorder();
    await handler({ body: { to: "student@dasmarinas.sti.edu.ph", template: "requestStatus", name: "Student", recordType: "Absent Slip", status } }, statusResponse);
    assert.equal(statusResponse.statusCode, 200);
  }
  assert.equal(sent.text.includes("relay"), false);
  for (const template of ["toString", "constructor", "__proto__", null]) {
    const invalid = recorder();
    await handler({ body: { to: "student@dasmarinas.sti.edu.ph", template, name: "Student", recordType: "Slip", status: "Approved" } }, invalid);
    assert.equal(invalid.statusCode, 400);
  }

  let delivered;
  const reset = createPasswordResetHandler({ generateLink: async () => "https://internal.example/reset", deliver: async (_email, link) => { delivered = link; }, logger: { error() {} } });
  const resetRes = recorder();
  await reset({ body: { email: "student@example.edu", link: "https://attacker.example/" } }, resetRes);
  assert.deepEqual(resetRes.body, genericResponse);
  assert.equal(delivered, "https://internal.example/reset");
  const failedDelivery = createPasswordResetHandler({ generateLink: async () => "secret", deliver: async () => { throw new Error("SMTP secret"); }, logger: { error() {} } });
  const failedRes = recorder();
  await failedDelivery({ body: { email: "student@example.edu" } }, failedRes);
  assert.equal(failedRes.statusCode, 200);
  assert.deepEqual(failedRes.body, genericResponse);
  let generated = 0;
  const longReset = createPasswordResetHandler({ generateLink: async () => { generated += 1; return "link"; }, deliver: async () => {}, logger: { error() {} } });
  const longRes = recorder();
  await longReset({ body: { email: `${"a".repeat(245)}@example.edu` } }, longRes);
  assert.equal(longRes.statusCode, 200);
  assert.equal(generated, 0);
});

test("incident report status email verifies legacy recipient against the owner's user document", async () => {
  const sent = [];
  const handler = createSendEmail(async (message) => sent.push(message), {
    getIncidentReportCollection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ sid: "owner-1", email: "legacy-spoof@dasmarinas.sti.edu.ph" }) }) }) }),
    getUserCollection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ email: "owner@dasmarinas.sti.edu.ph" }) }) }) }),
  });
  const mismatched = recorder();
  await handler({ body: { reportId: "report-1", to: "legacy-spoof@dasmarinas.sti.edu.ph", template: "requestStatus", name: "Student", recordType: "Incident Report", status: "Denied" } }, mismatched);
  assert.equal(mismatched.statusCode, 403);
  assert.equal(sent.length, 0);

  const valid = recorder();
  await handler({ body: { reportId: "report-1", to: "owner@dasmarinas.sti.edu.ph", template: "requestStatus", name: "Student", recordType: "Incident Report", status: "Denied" } }, valid);
  assert.equal(valid.statusCode, 200);
  assert.equal(sent[0].to, "owner@dasmarinas.sti.edu.ph");

  const guidance = recorder();
  await createSendEmail(async () => {})({ body: { to: "guidance@dasmarinas.sti.edu.ph", template: "referralStatus", name: "Student", recordType: "Referral", status: "Approved" } }, guidance);
  assert.equal(guidance.statusCode, 200);
});

test("survey rejects mismatched identity, unavailable survey, and duplicate submission", async () => {
  let exists = false;
  let surveyExists = true;
  let released = true;
  let legacyDuplicate = false;
  let transactionQueue = Promise.resolve();
  const responseRef = { id: "deterministic-id" };
  const submit = createSubmitSurvey({
    getSurvey: () => ({ doc: () => ({ get: async () => ({ data: () => surveyExists ? ({ surveys: { wellbeing: { isReleased: released } } }) : undefined }) }) }),
    getResponses: () => ({ doc: () => responseRef, where() { return this; }, limit() { return { legacyQuery: true }; } }),
    firestore: () => ({ runTransaction: async (fn) => { const prior = transactionQueue; let release; transactionQueue = new Promise((resolve) => { release = resolve; }); await prior; try { return await fn({ get: async (ref) => ref.legacyQuery ? ({ empty: !legacyDuplicate }) : ({ exists }), create: () => { exists = true; } }); } finally { release(); } } }),
  });
  const request = { user: { uid: "student-1", role: "Student" }, body: { surveyName: "wellbeing", responses: [{ question: "Q", selectedAnswer: "A" }] } };
  const mismatch = recorder();
  await submit({ ...request, body: { ...request.body, studentId: "student-2" } }, mismatch);
  assert.equal(mismatch.statusCode, 403);
  surveyExists = false;
  const missing = recorder();
  await submit(request, missing);
  assert.equal(missing.statusCode, 400);
  surveyExists = true;
  released = false;
  const unavailable = recorder();
  await submit(request, unavailable);
  assert.equal(unavailable.statusCode, 400);
  released = true;
  const first = recorder();
  await submit(request, first);
  assert.equal(first.statusCode, 201);
  exists = false;
  legacyDuplicate = true;
  const legacy = recorder();
  await submit(request, legacy);
  assert.equal(legacy.statusCode, 409);
  legacyDuplicate = false;
  exists = true;
  const duplicate = recorder();
  await submit(request, duplicate);
  assert.equal(duplicate.statusCode, 409);

  exists = false;
  const concurrent = [recorder(), recorder()];
  const results = await Promise.all(concurrent.map((res) => submit(request, res).then(() => res.statusCode)));
  assert.deepEqual(results.sort(), [201, 409]);
});

test("survey accepts 121-character names and complete legacy surveys above 200 questions", async () => {
  const questions = Array.from({ length: 225 }, (_, i) => ({ question: `Question ${i}` }));
  let saved;
  const submit = createSubmitSurvey({
    getSurvey: () => ({ doc: () => ({ get: async () => ({ data: () => ({ surveys: { ["s".repeat(121)]: { isReleased: true, questions } } }) }) }) }),
    getResponses: () => ({ doc: () => ({ id: "response-id" }) }),
    firestore: () => ({ runTransaction: async (fn) => fn({ get: async () => ({ exists: false }), create: (_ref, payload) => { saved = payload; } }) }),
  });
  const surveyName = "s".repeat(121);
  const valid = recorder();
  await submit({ user: { uid: "student-1", role: "Student" }, body: { surveyName, responses: questions.map((q) => ({ question: q.question, selectedAnswer: "A" })) } }, valid);
  assert.equal(valid.statusCode, 201);
  assert.equal(saved.responses.length, 225);

  for (const responses of [[], questions.slice(1).map((q) => ({ question: q.question, selectedAnswer: "A" })), [...questions.map((q) => ({ question: q.question, selectedAnswer: "A" })), { question: "extra", selectedAnswer: "A" }]]) {
    const invalid = recorder();
    await submit({ user: { uid: "student-2", role: "Student" }, body: { surveyName, responses } }, invalid);
    assert.equal(invalid.statusCode, 400);
  }
});

test("referral notification uses the validated referredBy fallback", async () => {
  const filename = path.resolve(__dirname, "../../firestore/main/controller/referralController.js");
  let notification;
  const collection = { doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }), set: async (value) => { notification = value.data[0]; } }) };
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "../models/referralModel") return { getReferralFormCollection: () => ({ doc: () => ({ set: async () => {} }) }) };
    if (name === "../models/notificationModel") return { getNotificationCollection: () => collection };
    if (name === "firebase-admin/firestore") return { FieldValue: {}, Timestamp: { fromDate: (date) => date } };
    if (name === "firebase-admin") return { firestore: () => ({ collection: () => ({ add: async () => {} }), FieldValue: { serverTimestamp: () => new Date() } }) };
    if (name === "../models/chartDataModel" || name === "../models/contentManagementModel") return {};
    if (name === "../../../middleware/errorHandler") return { respondWithError: (_req, res) => res.status(500).json({ error: "failed" }) };
    return original.call(this, name, parent, main);
  };
  try {
    delete require.cache[filename];
    const { addReferral } = require(filename);
    const body = { schoolYear: "2026-2027", gradeLevel: "12", sid: "2026-0001", email: "student@example.edu", studentName: "Student", program: "STEM", gender: "X", status: "Pending", age: 18, counselingTypeCategory: "Guidance", violation: "Other", levelOfPriority: "Normal", actionTaken: "None", reasonForReferral: "Support" };
    const res = recorder();
    await addReferral({ user: { uid: "teacher-1", name: "Teacher" }, body }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(notification.subject, "Teacher has submitted a referral");
  } finally { Module._load = original; delete require.cache[filename]; }
});
