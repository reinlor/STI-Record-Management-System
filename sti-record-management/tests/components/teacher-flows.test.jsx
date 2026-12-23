import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import axios from "axios";
import TeacherHomepage from "../../src/pages/Teacher/TeacherHomepage.jsx";
import TeacherDashboard from "../../src/pages/Teacher/content/TeacherDashboard.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

const authData = { user: { uid: "teacher-20", role: "Teacher" }, role: "Teacher", isAuthenticated: true, loading: false };
const wrapper = (child) => <AuthContext.Provider value={{ authData, logout: vi.fn() }}><MemoryRouter>{child}</MemoryRouter></AuthContext.Provider>;
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("teacher flows", () => {
  it("loads referrals through the employee API and clears its polling interval", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    const set = vi.spyOn(globalThis, "setInterval");
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [] });
    const view = render(wrapper(<TeacherHomepage />));
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/referral/get/employee/teacher-20"));
    view.unmount();
    expect(clear).toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(expect.any(Function), 60000);
  });
  it("does not subscribe to Firestore for referrals", async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [] });
    const view = render(wrapper(<TeacherHomepage />));
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/referral/get/employee/teacher-20"));
    const firestore = await import("firebase/firestore");
    expect(firestore.onSnapshot.mock.calls).toHaveLength(1);
    expect(firestore.onSnapshot.mock.calls[0][0].args.slice(1)).toEqual(["content", "announcement"]);
    view.unmount();
  });
});


