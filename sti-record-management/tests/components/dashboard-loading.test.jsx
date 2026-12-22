import React, { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import axios from "axios";
import Dashboard from "../../src/pages/GuidancePersonnel/dashboard/Dashboard.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/StatCard", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/ViolationFrequency", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/RequestTypeFrequency", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/Leaderboard", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/SummaryReport", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/ModuleShortcuts", () => ({ default: () => <div /> }));
vi.mock("../../src/pages/GuidancePersonnel/dashboard/blocks/TodoList", () => ({ default: () => <div /> }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Dashboard loading under StrictMode", () => {
  it("restarts a stale first fetch on the second effect mount and clears the spinner", async () => {
    const responses = [];
    vi.mocked(axios.get).mockImplementation(() => new Promise((resolve) => responses.push(resolve)));
    const authData = { isGuest: true, uid: "guest-casey", user: { uid: "guest-casey" } };

    const view = render(<StrictMode><AuthContext.Provider value={{ authData }}><Dashboard /></AuthContext.Provider></StrictMode>);

    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(4));
    const payload = { data: [] };
    responses[2](payload);
    responses[3]({ data: {} });

    await waitFor(() => expect(view.container.querySelector(".grid")).toBeTruthy());
    expect(view.container.querySelectorAll(".animate-\\[pulseDot_1s_infinite\\]")).toHaveLength(0);
  });
});
