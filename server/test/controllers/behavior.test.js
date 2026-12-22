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
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(await fs.readdir(directory), []);
  });
});

test("summary sends only de-identified allowed fields and enforces payload schema", async () => {
  let outbound;
  const handler = createGetSummary(async (_url, body) => {
    outbound = body;
    return { data: { choices: [{ message: { content: '{"shortSummary":"ok","detailedSummary":"ok"}' } }] } };
  });
  const res = recorder();
  await handler({ body: { allData: { studentName: "Alex Sample", email: "alex@example.com", sid: "1234567890", notes: "Call Alex Sample at 555-123-4567" }, slipData: [{ address: "42 Sample St", detail: "alex@example.com" }] } }, res);
  assert.equal(res.statusCode, 200);
  const sent = outbound.messages[0].content;
  assert.equal(sent.includes("Alex Sample"), false);
  assert.equal(sent.includes("alex@example.com"), false);
  assert.equal(sent.includes("1234567890"), false);
  assert.equal(sent.includes("42 Sample St"), false);
  assert.match(sent, /\[STUDENT\]/);
  assert.match(sent, /\[EMAIL\]/);
  assert.equal((await (async () => { const bad = recorder(); await handler({ body: { allData: {}, slipData: {}, extra: "x" } }, bad); return bad; })()).statusCode, 400);
  const tooLarge = recorder();
  await handler({ body: { allData: { notes: "x".repeat(512 * 1024) }, slipData: [] } }, tooLarge);
  assert.equal(tooLarge.statusCode, 413);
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
  assert.equal(sent.text.includes("relay"), false);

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
});

test("survey rejects mismatched identity, unavailable survey, and duplicate submission", async () => {
  let exists = false;
  let surveyExists = true;
  let released = true;
  let transactionQueue = Promise.resolve();
  const responseRef = { id: "deterministic-id" };
  const submit = createSubmitSurvey({
    getSurvey: () => ({ doc: () => ({ get: async () => ({ data: () => surveyExists ? ({ surveys: { wellbeing: { isReleased: released } } }) : undefined }) }) }),
    getResponses: () => ({ doc: () => responseRef }),
    firestore: () => ({ runTransaction: async (fn) => { const prior = transactionQueue; let release; transactionQueue = new Promise((resolve) => { release = resolve; }); await prior; try { return await fn({ get: async () => ({ exists }), create: () => { exists = true; } }); } finally { release(); } } }),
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
  const duplicate = recorder();
  await submit(request, duplicate);
  assert.equal(duplicate.statusCode, 409);

  exists = false;
  const concurrent = [recorder(), recorder()];
  const results = await Promise.all(concurrent.map((res) => submit(request, res).then(() => res.statusCode)));
  assert.deepEqual(results.sort(), [201, 409]);
});
