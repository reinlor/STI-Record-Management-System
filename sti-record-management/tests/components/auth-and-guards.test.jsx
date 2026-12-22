import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import axios from "axios";
import { onAuthStateChanged } from "firebase/auth";
import ProtectedRoute from "../../src/ProtectedRoute.jsx";
import LoginBeta from "../../src/login/LoginBeta.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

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
});

