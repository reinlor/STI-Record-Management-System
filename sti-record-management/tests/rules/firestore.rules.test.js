import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const projectId = "demo-record-management-rules";
let testEnv;

beforeAll(async () => {
  const rulesPath = resolve(globalThis.process.cwd(), "..", "firestore.rules");
  const rules = await readFile(rulesPath, "utf8");
  const emulatorAddress = globalThis.process?.env?.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
  const separator = emulatorAddress.lastIndexOf(":");
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: emulatorAddress.slice(0, separator),
      port: Number(emulatorAddress.slice(separator + 1)),
      rules,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, "content", "announcement"), { messages: [] }),
      setDoc(doc(db, "content", "wellness"), { link: "https://example.invalid" }),
      setDoc(doc(db, "content", "program"), { private: true }),
      setDoc(doc(db, "students", "student-a"), { name: "Student A" }),
      setDoc(doc(db, "students", "student-b"), { name: "Student B" }),
      setDoc(doc(db, "absentSlips", "slip-a"), { sid: "student-a" }),
      setDoc(doc(db, "absentSlips", "slip-b"), { sid: "student-b" }),
      setDoc(doc(db, "incidentReport", "incident-a"), { sid: "student-a" }),
      setDoc(doc(db, "incidentReport", "incident-b"), { sid: "student-b" }),
      setDoc(doc(db, "studentCases", "case-a"), { sid: "student-a" }),
      setDoc(doc(db, "referralForm", "referral-a"), { employeeID: "teacher-a" }),
      setDoc(doc(db, "notification", "student"), { "student-a": [{ notifID: "n1" }] }),
      setDoc(doc(db, "auditLog", "audit-a"), { action: "test" }),
      setDoc(doc(db, "backupLogs", "backup-a"), { status: "success" }),
    ]);
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

describe("Firestore client rules", () => {
  it("denies unauthenticated reads and writes", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "content", "announcement")));
    await assertFails(getDoc(doc(db, "students", "student-a")));
    await assertFails(setDoc(doc(db, "content", "announcement"), { messages: [] }));
  });

  it("allows only the authenticated student's own profile and request records", async () => {
    const db = testEnv.authenticatedContext("student-a").firestore();
    await assertSucceeds(getDoc(doc(db, "students", "student-a")));
    await assertFails(getDoc(doc(db, "students", "student-b")));

    const ownRequests = query(
      collection(db, "absentSlips"),
      where("sid", "==", "student-a")
    );
    await assertSucceeds(getDocs(ownRequests));
    await assertFails(getDocs(collection(db, "absentSlips")));
    await assertFails(getDocs(query(
      collection(db, "absentSlips"),
      where("sid", "==", "student-b")
    )));
    await assertSucceeds(getDoc(doc(db, "incidentReport", "incident-a")));
    await assertFails(getDoc(doc(db, "incidentReport", "incident-b")));
  });

  it("denies cross-user reads and all direct notification access", async () => {
    const ownerDb = testEnv.authenticatedContext("student-a").firestore();
    const otherDb = testEnv.authenticatedContext("student-b").firestore();
    await assertFails(getDoc(doc(otherDb, "absentSlips", "slip-a")));
    await assertSucceeds(getDoc(doc(ownerDb, "incidentReport", "incident-a")));
    await assertFails(getDoc(doc(ownerDb, "notification", "student")));
    await assertFails(getDoc(doc(otherDb, "notification", "student")));
  });

  it("allows only the named published content documents and no client writes", async () => {
    const db = testEnv.authenticatedContext("student-a").firestore();
    await assertSucceeds(getDoc(doc(db, "content", "announcement")));
    await assertSucceeds(getDoc(doc(db, "content", "wellness")));
    await assertFails(getDoc(doc(db, "content", "program")));
    await assertFails(getDocs(collection(db, "content")));
    await assertFails(setDoc(doc(db, "content", "announcement"), { messages: [] }));
    await assertFails(setDoc(doc(db, "students", "student-a"), { name: "Changed" }));
    await assertFails(setDoc(doc(db, "absentSlips", "new-slip"), { sid: "student-a" }));
  });

  it("denies direct reads and writes on sensitive staff collections", async () => {
    const db = testEnv.authenticatedContext("guidance-a").firestore();
    for (const [collectionName, documentId] of [
      ["students", "student-a"],
      ["absentSlips", "slip-a"],
      ["incidentReport", "incident-a"],
      ["studentCases", "case-a"],
      ["referralForm", "referral-a"],
      ["notification", "student"],
      ["auditLog", "audit-a"],
      ["backupLogs", "backup-a"],
    ]) {
      await assertFails(getDoc(doc(db, collectionName, documentId)));
      await assertFails(getDocs(collection(db, collectionName)));
      await assertFails(setDoc(doc(db, collectionName, "client-write"), { denied: true }));
    }
  });

  it("does not trust role-like custom claims to bypass owner boundaries", async () => {
    const roleClaimDb = testEnv.authenticatedContext("student-b", { role: "Admin" }).firestore();
    const nestedClaimDb = testEnv.authenticatedContext("student-b", {
      customClaims: { role: "Super Admin" },
    }).firestore();
    await assertFails(getDoc(doc(roleClaimDb, "students", "student-a")));
    await assertFails(getDocs(collection(roleClaimDb, "studentCases")));
    await assertFails(getDoc(doc(nestedClaimDb, "notification", "student")));
  });
});
