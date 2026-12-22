import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import axios from "axios";
import { onAuthStateChanged, signInWithEmailAndPassword } from "firebase/auth";
import { toast } from "react-toastify";
import ProtectedRoute from "../../src/ProtectedRoute.jsx";
import LoginBeta from "../../src/login/LoginBeta.jsx";
import AuthProvider, { AuthContext } from "../../src/AuthProvider.jsx";

vi.mock("react-toastify", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function protectedRoute(authData, requiredRole) {
  return render(<AuthContext.Provider value={{ authData }}><MemoryRouter initialEntries={["/protected"]}><Routes><Route path="/protected" element={<ProtectedRoute requiredRole={requiredRole}><span>Secret</span></ProtectedRoute>} /><Route path="/" element={<span>Login</span>} /><Route path="/error401" element={<span>Denied</span>} /></Routes></MemoryRouter></AuthContext.Provider>);
}

describe("ProtectedRoute", () => {
  it.each([["Admin", "Admin"], ["Super Admin", ["Admin", "Super Admin"]]])("allows role %s", (role, requiredRole) => {
    protectedRoute({ role, isAuthenticated: true, loading: false }, requiredRole);
    expect(screen.getByText("Secret")).toBeTruthy();
  });
  it.each([["Teacher", "Admin"], [null, "Admin"], ["Teacher", ["Admin", "Super Admin"]], [null, ["Admin"]]])("denies invalid or missing role", (role, requiredRole) => {
    protectedRoute({ role, isAuthenticated: true, loading: false }, requiredRole);
    expect(screen.getByText("Denied")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
  });
  it("shows loading and redirects unauthenticated users without protected content", () => {
    protectedRoute({ role: "Admin", isAuthenticated: true, loading: true }, "Admin");
    expect(screen.getByText("Loading...")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
    cleanup();
    protectedRoute({ role: "Admin", isAuthenticated: false, loading: false }, ["Admin"]);
    expect(screen.getByText("Login")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
  });
});

describe("LoginBeta password reset", () => {
  const renderLogin = () => {
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      callback(null);
      return vi.fn();
    });
    return render(<AuthContext.Provider value={{ login: vi.fn() }}><MemoryRouter><LoginBeta /></MemoryRouter></AuthContext.Provider>);
  };
  it("does not render hardcoded test credentials", async () => {
    renderLogin();
    await screen.findByRole("button", { name: /forgot password/i });
    expect(document.body.textContent).not.toMatch(/test@example\.com|password123/i);
    expect(screen.getByPlaceholderText("you@example.com")).toBeTruthy();
  });
  it("submits only the email and shows generic feedback", async () => {
    vi.mocked(axios.post).mockResolvedValueOnce({ data: {} });
    renderLogin();
    fireEvent.click(await screen.findByRole("button", { name: /forgot password/i }));
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "private@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith("/reset-password", { email: "private@example.com" }));
    expect(document.body.textContent).not.toMatch(/account.*not found|reset link.*https?:/i);
  });

  it("loads the signed-in user's own profile with its Firebase token before completing login", async () => {
    const token = "fresh-firebase-id-token";
    const user = { uid: "student-42", getIdToken: vi.fn().mockResolvedValue(token) };
    let authStateListener;
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      authStateListener = callback;
      void callback(null);
      return vi.fn();
    });
    vi.mocked(signInWithEmailAndPassword).mockResolvedValueOnce({ user });
    vi.mocked(axios.get).mockResolvedValueOnce({
      data: { user: { uid: user.uid, role: "Student", displayName: "Test Student" } },
    });

    render(<MemoryRouter><AuthProvider><LoginBeta /></AuthProvider></MemoryRouter>);
    fireEvent.change(await screen.findByPlaceholderText("you@example.com"), { target: { value: "student@example.com" } });
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: "correct-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Login" }));

    await waitFor(() => expect(signInWithEmailAndPassword).toHaveBeenCalled());
    await act(async () => { await authStateListener(user); });
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/user/me", {
      headers: { Authorization: `Bearer ${token}` },
    }));
    expect(user.getIdToken).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Authentication required")).toBeNull();
  });

  it("does not call /user/me while Firebase has no authenticated user", async () => {
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      void callback(null);
      return vi.fn();
    });

    render(<MemoryRouter><AuthProvider><LoginBeta /></AuthProvider></MemoryRouter>);
    await screen.findByRole("button", { name: "Login" });

    expect(axios.get).not.toHaveBeenCalledWith("/user/me", expect.anything());
  });

  it("does not show 'Authentication required' when a cached session fails /user/me with 401 on initial load", async () => {
    const cachedUser = { uid: "cached-1", getIdToken: vi.fn().mockResolvedValue("stale-token") };
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      void callback(cachedUser);
      return vi.fn();
    });
    vi.mocked(axios.get).mockRejectedValueOnce({
      response: { status: 401, data: { error: "Authentication required" } },
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LoginBeta />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await screen.findByRole("button", { name: "Login" });
    expect(screen.queryByText("Authentication required")).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ["Student", "/pupil", "Student Dashboard"],
    ["Teacher", "/educator", "Teacher Dashboard"],
    ["Admin", "/guidance", "Guidance Dashboard"],
    ["Disciplinary", "/guidance", "Guidance Dashboard"],
    ["Super Admin", "/guidance", "Guidance Dashboard"],
  ])("refetches /user/me after login and redirects %s to %s even if the same UID was cached", async (role, routePath, heading) => {
    const cachedUser = { uid: "same-uid", getIdToken: vi.fn().mockResolvedValue("stale-token") };
    const freshUser = { uid: "same-uid", getIdToken: vi.fn().mockResolvedValue("fresh-token") };
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      // Initial load fires once with cached session; Firebase will NOT fire again on same-UID sign-in.
      void callback(cachedUser);
      return vi.fn();
    });
    vi.mocked(axios.get)
      .mockRejectedValueOnce({ response: { status: 401, data: { error: "Authentication required" } } })
      .mockResolvedValueOnce({ data: { user: { uid: "same-uid", role, displayName: `${role} User` } } });
    vi.mocked(signInWithEmailAndPassword).mockResolvedValueOnce({ user: freshUser });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LoginBeta />} />
            <Route path={routePath} element={<span>{heading}</span>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.change(await screen.findByPlaceholderText("you@example.com"), { target: { value: "user@example.com" } });
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: "secret" } });
    expect(screen.queryByText("Authentication required")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Login" }));

    await screen.findByText(heading);
    expect(freshUser.getIdToken).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenNthCalledWith(2, "/user/me", {
      headers: { Authorization: "Bearer fresh-token" },
    });
    expect(toast.success).toHaveBeenCalledWith("Welcome!");
    expect(screen.queryByText("Authentication required")).toBeNull();
  });

  it("shows the real error and does not toast Welcome! or redirect when /user/me fails right after sign-in", async () => {
    const freshUser = { uid: "student-99", getIdToken: vi.fn().mockResolvedValue("token-99") };
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      void callback(null);
      return vi.fn();
    });
    vi.mocked(signInWithEmailAndPassword).mockResolvedValueOnce({ user: freshUser });
    vi.mocked(axios.get).mockRejectedValueOnce({
      response: { status: 401, data: { error: "Authentication required" } },
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LoginBeta />} />
            <Route path="/pupil" element={<span>Student Dashboard</span>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    fireEvent.change(await screen.findByPlaceholderText("you@example.com"), { target: { value: "student@example.com" } });
    fireEvent.change(document.querySelector('input[type="password"]'), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Login" }));

    await screen.findByText("Authentication required");
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByText("Student Dashboard")).toBeNull();
  });
});

