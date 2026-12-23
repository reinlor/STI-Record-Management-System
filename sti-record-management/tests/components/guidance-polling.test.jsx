import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  if (options.polling !== false) expect(clear).toHaveBeenCalled();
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
  it("loads backup logs and schedule on mount without background polling", async () => {
    const set = vi.spyOn(globalThis, "setInterval");
    vi.mocked(axios.get).mockImplementation(async (url) => ({ data: url === "/backup/logs" ? { logs: [] } : { schedule: "none" } }));
    const view = renderAuthed(<BackupNRestore />);
    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledWith("/backup/logs");
      expect(axios.get).toHaveBeenCalledWith("/backup/schedule");
    });
    view.unmount();
    expect(set.mock.calls.filter(([, delay]) => delay > 1000)).toHaveLength(0);
  });
  it("loads audit logs once without background polling", async () => {
    const set = vi.spyOn(globalThis, "setInterval");
    await verifyPolling(AuditList, "/user/audit-log", { polling: false });
    expect(set.mock.calls.filter(([, delay]) => delay > 1000)).toHaveLength(0);
  });
  it("refreshes audit logs on demand", async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [] });
    render(<AuditList />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(2));
  });
  it("loads teacher referrals through the authenticated employee API", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    const set = vi.spyOn(globalThis, "setInterval");
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [] });
    const view = renderAuthed(<TeacherHomepage />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/referral/get/employee/t-1"));
    view.unmount();
    expect(clear).toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(expect.any(Function), 60000);
  });
});


