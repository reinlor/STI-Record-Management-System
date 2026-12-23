"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { response, request } = require("../helpers/fakes");

function validStudentBody(overrides = {}) {
  return {
    sid: "2026-0001",
    isArchived: false,
    studentProfile: {
      firstName: "Ana",
      lastName: "Santos",
      middleName: "R",
      academicLevel: "Tertiary",
      gender: "Female",
      birthday: "2005-01-15",
      program: "BSIT",
    },
    contactInfo: {
      email: "ana.santos@dasmarinas.sti.edu.ph",
      contactNo: "09171234567",
      address: {
        currentAddress: "Dasmarinas",
      },
    },
    ...overrides,
  };
}

function loadStudentController(options = {}) {
  const filename = path.resolve(__dirname, "../../firestore/main/controller/studentController.js");
  const studentDocs = new Map(Object.entries(options.seedStudents || {}));
  const userDocs = new Map(Object.entries(options.seedUsers || {}));
  const authUsers = new Map();
  const events = [];
  const createdPasswords = [];
  const resetDeliveries = [];
  const auditWrites = [];
  const notifWrites = [];

  const hooks = {
    failStudentSet: false,
    failAuthCreate: false,
    failUserSet: false,
    failAuthDelete: false,
    failStudentDelete: false,
    failNotification: false,
    failAudit: false,
    failResetEmail: false,
    ...options,
  };

  const makeCollection = (store, label, failSetFlag, failDeleteFlag) => ({
    doc(id) {
      return {
        id,
        get: async () => ({ id, exists: store.has(id), data: () => store.get(id) }),
        set: async (value, opts = {}) => {
          if (failSetFlag && hooks[failSetFlag]) {
            const err = new Error(`Simulated ${label} set failure`);
            err.code = "internal";
            throw err;
          }
          events.push(`${label}.set:${id}`);
          store.set(id, opts.merge ? { ...store.get(id), ...value } : value);
        },
        delete: async () => {
          events.push(`${label}.delete:${id}`);
          if (failDeleteFlag && hooks[failDeleteFlag]) {
            const err = new Error(`Simulated ${label} delete failure`);
            err.code = "cleanup-error";
            throw err;
          }
          store.delete(id);
        },
      };
    },
  });

  const notifCollection = {
    doc() {
      return {
        get: async () => {
          if (hooks.failNotification) {
            const err = new Error("Notification store down");
            err.code = "unavailable";
            throw err;
          }
          return { exists: true, data: () => ({ data: [] }) };
        },
        set: async (value) => {
          if (hooks.failNotification) {
            const err = new Error("Notification store down");
            err.code = "unavailable";
            throw err;
          }
          notifWrites.push(value);
        },
      };
    },
  };

  const admin = {
    auth: () => ({
      createUser: async (data) => {
        if (hooks.failAuthCreate) {
          const err = new Error("Auth create failed");
          err.code = "auth/internal-error";
          throw err;
        }
        events.push(`auth.create:${data.uid}`);
        createdPasswords.push(data.password);
        authUsers.set(data.uid, data);
        return { uid: data.uid };
      },
      deleteUser: async (uid) => {
        events.push(`auth.delete:${uid}`);
        if (hooks.failAuthDelete) {
          const err = new Error("Auth delete failed");
          err.code = "auth/internal-error";
          throw err;
        }
        authUsers.delete(uid);
      },
      generatePasswordResetLink: async (email) => {
        if (hooks.failResetEmail) {
          const err = new Error("Reset link failed");
          err.code = "auth/internal-error";
          throw err;
        }
        return `https://reset.example.internal/action?email=${encodeURIComponent(email)}&oobCode=secret-token`;
      },
    }),
    firestore: Object.assign(
      () => ({
        collection: (name) => {
          if (name === "auditLog") {
            return {
              add: async (entry) => {
                if (hooks.failAudit) {
                  const err = new Error("Audit log down");
                  err.code = "unavailable";
                  throw err;
                }
                auditWrites.push(entry);
                return { id: `audit-${auditWrites.length}` };
              },
            };
          }
          return { doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) };
        },
      }),
      { FieldValue: { serverTimestamp: () => "now" } }
    ),
  };

  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "../models/studentModel.js") {
      return { getStudentCollection: () => makeCollection(studentDocs, "student", "failStudentSet", "failStudentDelete") };
    }
    if (name === "../models/userModel.js") {
      return { getUserCollection: () => makeCollection(userDocs, "user", "failUserSet", null) };
    }
    if (name === "../models/notificationModel.js") {
      return { getNotificationCollection: () => notifCollection };
    }
    if (name === "../../../config/cloudinary.js") {
      return { uploader: { upload: async () => ({ secure_url: "u", public_id: "p" }), destroy: async () => {} } };
    }
    if (name === "../../../modules/email/emailController") {
      return {
        sendPasswordResetEmail: async (email, link) => {
          if (hooks.failResetEmail) {
            const err = new Error("SMTP secret error");
            err.code = "ECONNREFUSED";
            throw err;
          }
          resetDeliveries.push({ email, link });
        },
      };
    }
    if (name === "firebase-admin") return admin;
    return original.call(this, name, parent, main);
  };

  try {
    delete require.cache[filename];
    return {
      controller: require(filename),
      hooks,
      studentDocs,
      userDocs,
      authUsers,
      events,
      createdPasswords,
      resetDeliveries,
      auditWrites,
      notifWrites,
    };
  } finally {
    Module._load = original;
  }
}

function makeTrackedResponse() {
  let sendCalls = 0;
  const res = response();
  res.headersSent = false;
  const origJson = res.json.bind(res);
  const origSend = res.send.bind(res);
  res.json = (body) => {
    sendCalls++;
    res.headersSent = true;
    return origJson(body);
  };
  res.send = (body) => {
    sendCalls++;
    res.headersSent = true;
    return origSend(body);
  };
  res.getSendCalls = () => sendCalls;
  return res;
}

test("addStudent uses unique random password, delivers reset email internally, and never leaks secrets", async () => {
  const ctx = loadStudentController();
  const req1 = request({ user: { uid: "admin-1", role: "Admin", name: "Admin One" }, body: validStudentBody({ sid: "2026-0001" }) });
  const req2 = request({
    user: { uid: "admin-1", role: "Admin", name: "Admin One" },
    body: validStudentBody({
      sid: "2026-0002",
      contactInfo: { email: "ben.cruz@dasmarinas.sti.edu.ph", contactNo: "09171234568", address: { currentAddress: "Dasmarinas" } },
    }),
  });

  const res1 = makeTrackedResponse();
  const res2 = makeTrackedResponse();
  await ctx.controller.addStudent(req1, res1);
  await ctx.controller.addStudent(req2, res2);

  assert.equal(res1.statusCode, 201);
  assert.equal(res2.statusCode, 201);
  assert.equal(res1.getSendCalls(), 1);
  assert.equal(res2.getSendCalls(), 1);
  assert.equal(ctx.createdPasswords.length, 2);
  assert.notEqual(ctx.createdPasswords[0], "student1234");
  assert.notEqual(ctx.createdPasswords[1], "student1234");
  assert.notEqual(ctx.createdPasswords[0], ctx.createdPasswords[1]);
  assert.ok(ctx.createdPasswords[0].length >= 32);
  assert.equal(res1.body.passwordResetEmailSent, true);
  assert.equal(res1.body.notificationSent, true);
  assert.equal(res1.body.auditLogged, true);
  assert.equal(ctx.resetDeliveries.length, 2);

  const serialized = JSON.stringify(res1.body);
  assert.equal(serialized.includes(ctx.createdPasswords[0]), false);
  assert.equal(serialized.includes("oobCode"), false);
  assert.equal(serialized.includes("secret-token"), false);
  assert.equal("password" in res1.body, false);
});

test("addStudent rolls back created Auth and student docs in reverse order on user doc failure and allows repeat create", async () => {
  const ctx = loadStudentController({ failUserSet: true });
  const oldError = console.error;
  console.error = () => {};
  try {
    const failedRes = makeTrackedResponse();
    await ctx.controller.addStudent(
      request({ requestId: "req-rollback", user: { uid: "admin-1", role: "Admin", name: "Admin" }, body: validStudentBody({ sid: "2026-0099" }) }),
      failedRes
    );

    assert.equal(failedRes.statusCode, 500);
    assert.equal(failedRes.getSendCalls(), 1);
    assert.equal(failedRes.body.requestId, "req-rollback");
    assert.equal(JSON.stringify(failedRes.body).includes("Simulated user set failure"), false);
    assert.equal(ctx.studentDocs.has("2026-0099"), false);
    assert.equal(ctx.authUsers.has("2026-0099"), false);
    assert.equal(ctx.userDocs.has("2026-0099"), false);
    assert.deepEqual(ctx.events, [
      "student.set:2026-0099",
      "auth.create:2026-0099",
      "auth.delete:2026-0099",
      "student.delete:2026-0099",
    ]);

    // Repeat create succeeds cleanly once the transient failure clears.
    ctx.hooks.failUserSet = false;
    const retryRes = makeTrackedResponse();
    await ctx.controller.addStudent(
      request({ user: { uid: "admin-1", role: "Admin", name: "Admin" }, body: validStudentBody({ sid: "2026-0099" }) }),
      retryRes
    );
    assert.equal(retryRes.statusCode, 201);
    assert.equal(retryRes.getSendCalls(), 1);
    assert.equal(ctx.studentDocs.has("2026-0099"), true);
    assert.equal(ctx.authUsers.has("2026-0099"), true);
    assert.equal(ctx.userDocs.has("2026-0099"), true);
  } finally {
    console.error = oldError;
  }
});

test("addStudent does not delete a pre-existing student doc on duplicate sid or ignore cleanup failures safely", async () => {
  const ctx = loadStudentController({
    seedStudents: { "2026-1000": { sid: "2026-1000", existing: true } },
    failUserSet: true,
    failAuthDelete: true,
  });
  const oldError = console.error;
  console.error = () => {};
  try {
    const duplicateRes = makeTrackedResponse();
    await ctx.controller.addStudent(
      request({ user: { uid: "admin-1", role: "Admin" }, body: validStudentBody({ sid: "2026-1000" }) }),
      duplicateRes
    );
    assert.equal(duplicateRes.statusCode, 409);
    assert.equal(ctx.studentDocs.get("2026-1000").existing, true);

    const failWithCleanupErr = makeTrackedResponse();
    await ctx.controller.addStudent(
      request({ user: { uid: "admin-1", role: "Admin" }, body: validStudentBody({ sid: "2026-1001" }) }),
      failWithCleanupErr
    );
    assert.equal(failWithCleanupErr.statusCode, 500);
    assert.equal(failWithCleanupErr.getSendCalls(), 1);
    // Even though auth.deleteUser threw, student doc cleanup still ran.
    assert.equal(ctx.studentDocs.has("2026-1001"), false);
  } finally {
    console.error = oldError;
  }
});

test("addStudent sends exactly one 201 response when notification, audit log, and reset email fail", async () => {
  const ctx = loadStudentController({ failNotification: true, failAudit: true, failResetEmail: true });
  const oldError = console.error;
  console.error = () => {};
  try {
    const res = makeTrackedResponse();
    await ctx.controller.addStudent(
      request({ user: { uid: "admin-1", role: "Admin", name: "Admin One" }, body: validStudentBody({ sid: "2026-2000" }) }),
      res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(res.getSendCalls(), 1);
    assert.equal(res.body.notificationSent, false);
    assert.equal(res.body.auditLogged, false);
    assert.equal(res.body.passwordResetEmailSent, false);
    assert.equal(JSON.stringify(res.body).includes("SMTP secret"), false);
    assert.equal(ctx.studentDocs.has("2026-2000"), true);
    assert.equal(ctx.authUsers.has("2026-2000"), true);
    assert.equal(ctx.userDocs.has("2026-2000"), true);
  } finally {
    console.error = oldError;
  }
});
