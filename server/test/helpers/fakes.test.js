"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFirestore } = require("./fakes");

test("fake transaction create rejects an existing document", async () => {
  const db = createFirestore({ users: { existing: { name: "A" } } });
  await assert.rejects(db.runTransaction(async (tx) => tx.create(db.collection("users").doc("existing"), { name: "B" })), /already exists/);
});

test("fake startAfter cursor missing from the page safely leaves the query intact", async () => {
  const db = createFirestore({ users: { a: { name: "A" }, b: { name: "B" } } });
  const snapshot = await db.collection("users").orderBy("name").startAfter({ id: "missing" }).get();
  assert.deepEqual(snapshot.docs.map((doc) => doc.id), ["a", "b"]);
});
