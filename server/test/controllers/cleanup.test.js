"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { response, request } = require("../helpers/fakes");

function loadWithMocks(relative, mocks) {
  const filename = path.resolve(__dirname, "../..", relative);
  const original = Module._load;
  Module._load = function (name, parent, main) { return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, parent, main); };
  try { delete require.cache[filename]; return require(filename); }
  finally { Module._load = original; }
}

test("uploadController reports Cloudinary failure without returning provider details", async () => {
  const controller = loadWithMocks("firestore/main/controller/uploadController.js", {
    "../../../config/cloudinary.js": { uploader: { upload: async () => { throw new Error("provider-secret"); }, destroy: async () => {} } },
    "../models/uploadModel.js": { getUploadCollection: () => ({}) },
  });
  const oldError = console.error; console.error = () => {};
  try {
    const res = response();
    await controller.uploadImage(request({ file: { path: "unused" } }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(JSON.stringify(res.body).includes("provider-secret"), false);
  } finally { console.error = oldError; }
});

test("HTR controller maps Textract failures to an error response", async () => {
  const filename = path.join(os.tmpdir(), `htr-failure-${process.pid}.jpg`);
  await fs.writeFile(filename, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const controller = loadWithMocks("modules/photo-to-text/controllers/HTRController.js", {
    "@aws-sdk/client-textract": { TextractClient: class { async send() { throw new Error("textract failed"); } }, AnalyzeDocumentCommand: class { constructor(value) { this.value = value; } } },
    "../../../firestore/main/models/studentModel": { getStudentCollection: () => ({ get: async () => ({ size: 0 }) }) },
  });
  const oldError = console.error; console.error = () => {};
  try {
    const res = response();
    await controller.ocrUpload(request({ files: [{ path: filename }] }), res);
    assert.equal(res.statusCode, 500);
    assert.match(res.body.error, /textract failed/);
  } finally { console.error = oldError; await fs.rm(filename, { force: true }); }
});

test("bulk upload rejects malformed xlsx data", async () => {
  const controller = loadWithMocks("firestore/main/bulk/bulkUploadController.js", {
    "../models/studentModel": { getStudentCollection: () => ({}) },
    "../models/userModel": { getUserCollection: () => ({}) },
    "../models/notificationModel": { getNotificationCollection: () => ({}) },
    "firebase-admin": { firestore: { FieldValue: { serverTimestamp: () => "now" } }, auth: () => ({}) },
  });
  const oldError = console.error; console.error = () => {};
  try {
    const res = response();
    await controller.bulkUpload(request({ file: { buffer: Buffer.from("not an xlsx file") } }), res);
    assert.equal(res.statusCode, 500);
  } finally { console.error = oldError; }
});
