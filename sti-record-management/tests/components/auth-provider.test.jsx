import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AuthProvider from "../../src/AuthProvider.jsx";
import { onAuthStateChanged, onIdTokenChanged } from "firebase/auth";
import axios from "axios";

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe("AuthProvider", () => {
  it("renders children with safe default Firebase auth listeners", () => {
    render(<MemoryRouter><AuthProvider><span>Ready</span></AuthProvider></MemoryRouter>);
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(onAuthStateChanged).toHaveBeenCalled();
    expect(onIdTokenChanged).toHaveBeenCalled();
    expect(vi.mocked(onAuthStateChanged).mock.results[0].value).toEqual(expect.any(Function));
  });

  it("cancels queued notification callbacks when the provider unmounts", async () => {
    vi.useFakeTimers();
    const intervalSpy = vi.spyOn(globalThis, "setInterval");
    const play = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("Audio", class MockAudio { constructor() { this.play = play; this.pause = vi.fn(); } });
    let notificationPoll = 0;
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url === "/user/me") return { data: { user: { uid: "admin-1", role: "Admin" } } };
      if (url === "/notifications/guidance") {
        notificationPoll += 1;
        return { data: { notifications: notificationPoll === 1 ? [] : [
          { collectionType: "request", notifID: "n1", from: "Office", subject: "First" },
          { collectionType: "request", notifID: "n2", from: "Office", subject: "Second" },
        ] } };
      }
      return { data: {} };
    });
    const view = render(<MemoryRouter><AuthProvider><span>Ready</span></AuthProvider></MemoryRouter>);
    await act(async () => {
      vi.mocked(onAuthStateChanged).mock.calls[0][1]({ uid: "admin-1", getIdToken: async () => "token" });
    });
    await act(async () => {
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    });
    // Trigger the notification poll interval with a new notification set.
    const pollCallback = intervalSpy.mock.calls.find(([, ms]) => ms === 60000)?.[0];
    expect(pollCallback).toBeTypeOf("function");
    await act(async () => { pollCallback(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(play).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(play).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
