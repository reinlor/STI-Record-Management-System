import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import axios from "axios";
import NotificationIcon from "../../src/component/NotificationIcon.jsx";
import NotificationPage from "../../src/component/NotificationPage.jsx";
import GuidanceNotificationIcon from "../../src/component/GuidanceNotificationIcon.jsx";
import GuidanceNotificationPage from "../../src/component/GuidanceNotificationPage.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

const student = { user: { uid: "s-1", role: "Student" }, role: "Student", uid: "s-1", isAuthenticated: true, loading: false };
const renderStudent = (node) => render(<AuthContext.Provider value={{ authData: student }}><MemoryRouter>{node}</MemoryRouter></AuthContext.Provider>);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("student notifications", () => {
  it("loads the self notification endpoint and clears polling on unmount", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    const set = vi.spyOn(globalThis, "setInterval");
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { notifications: [] } });
    const view = renderStudent(<NotificationIcon />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/notifications/self"));
    view.unmount();
    expect(clear).toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(expect.any(Function), 60000);
  });
  it("skips notification polling while the document is hidden", async () => {
    const set = vi.spyOn(globalThis, "setInterval");
    vi.mocked(axios.get).mockResolvedValue({ data: { notifications: [] } });
    const view = renderStudent(<NotificationIcon />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));
    const poll = set.mock.calls[0][0];
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    poll();
    expect(axios.get).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    view.unmount();
  });
  it("renders an empty self notification page after an API failure", async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error("offline"));
    renderStudent(<NotificationPage uid="s-1" />);
    expect(await screen.findByText("Notifications")).toBeTruthy();
    expect(screen.getByText(/no notifications/i)).toBeTruthy();
  });
  it("marks a notification through the self read endpoint", async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { notifications: [{ notifID: "n-1", from: "Office", subject: "Notice", isRead: false }] } });
    renderStudent(<NotificationPage uid="s-1" />);
    await screen.findByText("Notice");
    fireEvent.click(screen.getByText("Notice").closest("tr"));
    expect(axios.get).toHaveBeenCalledWith("/notifications/self");
  });
});

describe("guidance notifications", () => {
  it.each([<GuidanceNotificationIcon key="icon" />, <GuidanceNotificationPage key="page" />])("uses the guidance endpoint, handles empty results, and clears polling", async (component) => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { notifications: [] } });
    const view = render(<MemoryRouter>{component}</MemoryRouter>);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/notifications/guidance"));
    view.unmount();
    expect(clear).toHaveBeenCalled();
  });
  it("renders an empty page when guidance notification loading fails", async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error("offline"));
    render(<MemoryRouter><GuidanceNotificationPage /></MemoryRouter>);
    expect(await screen.findByText("Guidance Notifications")).toBeTruthy();
    expect(screen.getByText(/no notifications/i)).toBeTruthy();
  });
});




