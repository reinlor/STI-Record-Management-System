import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import axios from "axios";
import Dashboard from "../../src/pages/GuidancePersonnel/dashboard/Dashboard.jsx";
import StudentList from "../../src/pages/GuidancePersonnel/student-records/StudentList.jsx";
import BackupNRestore from "../../src/pages/GuidancePersonnel/backup-and-restore/BackupNRestore.jsx";
import AuditList from "../../src/pages/GuidancePersonnel/audit-log/List.jsx";
import TeacherHomepage from "../../src/pages/Teacher/TeacherHomepage.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const renderAuthed = (child, authData = { user: { uid: "t-1", employeeID: "E-7", role: "Teacher", access: { backupRestore: true } }, uid: "t-1", role: "Teacher", isAuthenticated: true, loading: false }) => render(<AuthContext.Provider value={{ authData }}><MemoryRouter>{child}</MemoryRouter></AuthContext.Provider>);

async function verifyPolling(Component, endpoint, options = {}) {
  const clear = vi.spyOn(globalThis, "clearInterval");
  vi.mocked(axios.get).mockResolvedValue({ data: options.data || {} });
  const view = options.auth ? renderAuthed(<Component />, options.auth) : render(<Component />);
  await waitFor(() => expect(axios.get).toHaveBeenCalledWith(endpoint));
  view.unmount();
  expect(clear).toHaveBeenCalled();
}

describe("authenticated API polling", () => {
  it("loads dashboard charts and counters without Firestore", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    vi.mocked(axios.get).mockResolvedValue({ data: {} });
    const view = renderAuthed(<Dashboard />);
    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith("/chartData/retrieve");
      expect(axios.get).toHaveBeenCalledWith("/chartData/counters");
    });
    view.unmount();
    expect(clear).toHaveBeenCalled();
  });
  it("polls student records through /student and cleans the interval", async () => verifyPolling(StudentList, "/student", { auth: { user: { uid: "g-1", role: "Guidance" }, role: "Guidance", isAuthenticated: true, loading: false } }));
  it("polls backup logs and schedule and cleans the interval", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    vi.mocked(axios.get).mockImplementation(async (url) => ({ data: url === "/backup/logs" ? { logs: [] } : { schedule: "none" } }));
    const view = renderAuthed(<BackupNRestore />);
    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith("/backup/logs");
      expect(axios.get).toHaveBeenCalledWith("/backup/schedule");
    });
    view.unmount();
    expect(clear).toHaveBeenCalled();
  });
  it("polls audit logs every 30 seconds and cleans up", async () => {
    const set = vi.spyOn(globalThis, "setInterval");
    await verifyPolling(AuditList, "/user/audit-log");
    expect(set).toHaveBeenCalledWith(expect.any(Function), 30000);
  });
  it("loads teacher referrals through the authenticated employee API", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [] });
    const view = renderAuthed(<TeacherHomepage />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/referral/get/employee/t-1"));
    view.unmount();
    expect(clear).toHaveBeenCalled();
  });
});


