"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

function loadAppWithAuthSpy() {
  const filename = path.resolve(__dirname, "../../index.js");
  const originalLoad = Module._load;
  let authCalls = 0;
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === filename) {
      if (request === "./authentication") return (_req, _res, next) => { authCalls++; next(); };
      if (request === "./firestore/main/controller/userController") return { resetPassword: (_req, _res, next) => next() };
      if (request.startsWith("./firestore/") || request.startsWith("./modules/")) return (_req, _res, next) => next();
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[filename];
    return { app: require(filename), getAuthCalls: () => authCalls };
  } finally {
    Module._load = originalLoad;
  }
}

test("GET /health is public, uncached, and returns only liveness fields", async () => {
  const { app, getAuthCalls } = loadAppWithAuthSpy();
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^application\/json\b/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(body.status, "ok");
    assert.equal(typeof body.uptime, "number");
    assert.ok(body.uptime >= 0);
    assert.ok(Number.isFinite(Date.parse(body.timestamp)));
    assert.equal(new Date(body.timestamp).toISOString(), body.timestamp);
    for (const key of ["env", "projectId", "version", "secrets"]) {
      assert.equal(Object.hasOwn(body, key), false, `response excludes ${key}`);
    }
    assert.deepEqual(Object.keys(body).sort(), ["status", "timestamp", "uptime"]);
    assert.equal(getAuthCalls(), 0, "health request does not invoke authentication");

    const head = await fetch(`http://127.0.0.1:${server.address().port}/health`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("cache-control"), "no-store");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("/health is mounted after Helmet and before CORS, limiters, auth routes, and 404", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../index.js"), "utf8");
  const healthPosition = source.indexOf('app.get("/health"');
  assert.ok(healthPosition > source.indexOf("app.use(helmet("));
  assert.ok(healthPosition < source.indexOf("app.use(cors(corsOptions))"));
  assert.ok(healthPosition < source.indexOf("const apiLimiter = rateLimit("));
  assert.ok(healthPosition < source.indexOf('app.use("/student", apiLimiter, authMiddleware'));
  assert.ok(healthPosition < source.indexOf('app.use((req, res) => res.status(404)'));
});
