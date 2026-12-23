const STORAGE_KEY = "sti-gorms-guest-mode";

export const GUEST_ROLES = ["Admin", "Teacher", "Student"];

export function readGuestState() {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
    return value?.enabled && GUEST_ROLES.includes(value.role)
      ? { enabled: true, role: value.role }
      : { enabled: false, role: null };
  } catch {
    return { enabled: false, role: null };
  }
}

export function setGuestState(role) {
  if (!GUEST_ROLES.includes(role)) throw new Error("Unsupported guest role");
  const state = { enabled: true, role };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  return state;
}

export function clearGuestState() {
  sessionStorage.removeItem(STORAGE_KEY);
}

export const GUEST_ADMIN_ACCESS = {
  studentRecords: { canView: true, canEdit: true },
  studentCases: { canView: true, canEdit: true },
  userManagement: true,
  requestSlip: true,
  referralForm: true,
  backupRestore: true,
  wellness: true,
  contentManagement: true,
};

export function resolveGuestUser(role) {
  const displayName = role === "Admin" ? "Casey Sample (Guest)" : role === "Teacher" ? "Taylor Example (Guest)" : "Riley Demo (Guest)";
  return {
    uid: `guest-demo-${role.toLowerCase()}`,
    role,
    displayName,
    email: `${role.toLowerCase()}@example.edu`,
    isFirstLogin: false,
    employeeID: "EMP-DEMO-001",
    sid: "STU-DEMO-001",
    ...(role === "Admin" ? { access: GUEST_ADMIN_ACCESS } : {}),
  };
}
