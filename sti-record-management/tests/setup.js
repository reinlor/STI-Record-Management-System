import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })),
});
if (!globalThis.fetch) globalThis.fetch = vi.fn();
globalThis.localStorage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
globalThis.sessionStorage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };

vi.mock("../src/firebaseClient", () => ({ auth: { currentUser: { uid: "s-42" } }, db: {} }));
vi.mock("../../src/firebaseClient", () => ({ auth: { currentUser: { uid: "s-42" } }, db: {} }));
vi.mock("firebase/auth", () => ({
  signOut: vi.fn().mockResolvedValue(undefined),
  onAuthStateChanged: vi.fn(() => vi.fn()),
  onIdTokenChanged: vi.fn(() => vi.fn()),
  signInWithEmailAndPassword: vi.fn(),
  browserLocalPersistence: {},
  setPersistence: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn((...args) => ({ kind: "doc", args })),
  collection: vi.fn((...args) => ({ kind: "collection", args })),
  query: vi.fn((...args) => ({ kind: "query", args })),
  where: vi.fn((...args) => ({ kind: "where", args })),
  onSnapshot: vi.fn(() => vi.fn()),
  getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(),
}));
vi.mock("axios", () => {
  const axios = {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn().mockResolvedValue({ data: {} }),
    delete: vi.fn().mockResolvedValue({ data: {} }),
    defaults: { headers: { common: {} } },
  };
  return { default: axios };
});

afterEach(() => cleanup());


