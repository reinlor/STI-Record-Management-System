import { vi } from "vitest";

export const makeAuthData = (role, overrides = {}) => ({
  user: { uid: "student-123", role, displayName: "Test User" },
  role,
  uid: "student-123",
  isAuthenticated: Boolean(role),
  loading: false,
  ...overrides,
});

export const authRoles = {
  student: () => makeAuthData("Student"),
  teacher: () => makeAuthData("Teacher"),
  guidance: () => makeAuthData("Guidance"),
  admin: () => makeAuthData("Admin"),
  superAdmin: () => makeAuthData("Super Admin"),
  loading: () => makeAuthData(null, { loading: true }),
  unauthenticated: () => makeAuthData(null),
};

export const createApiMock = () => ({
  get: vi.fn().mockResolvedValue({ data: {} }),
  post: vi.fn().mockResolvedValue({ data: {} }),
  put: vi.fn().mockResolvedValue({ data: {} }),
  delete: vi.fn().mockResolvedValue({ data: {} }),
});

export const createSnapshotListener = () => {
  const unsubscribe = vi.fn();
  return { unsubscribe, onSnapshot: vi.fn(() => unsubscribe) };
};
