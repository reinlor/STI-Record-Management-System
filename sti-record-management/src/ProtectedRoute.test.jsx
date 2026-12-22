import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import ProtectedRoute from "./ProtectedRoute";
import { AuthContext } from "./AuthProvider";

function check(authData, requiredRole) {
  return render(<AuthContext.Provider value={{ authData }}><MemoryRouter initialEntries={["/protected"]}><Routes><Route path="/protected" element={<ProtectedRoute requiredRole={requiredRole}><span>Secret</span></ProtectedRoute>} /><Route path="/" element={<span>Login</span>} /><Route path="/error401" element={<span>Denied</span>} /></Routes></MemoryRouter></AuthContext.Provider>);
}
afterEach(cleanup);

describe("ProtectedRoute roles", () => {
  it.each([["Admin", "Admin"], ["Super Admin", ["Admin", "Super Admin"]]])("allows authorized role %s", (role, requiredRole) => {
    check({ role, isAuthenticated: true, loading: false }, requiredRole);
    expect(screen.getByText("Secret")).toBeTruthy();
  });
  it.each([["Teacher", "Admin"], [null, "Admin"], ["Teacher", ["Admin", "Super Admin"]], [null, ["Admin"]]])("denies invalid role", (role, requiredRole) => {
    check({ role, isAuthenticated: true, loading: false }, requiredRole);
    expect(screen.getByText("Denied")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
  });
  it("does not render protected children while loading or unauthenticated", () => {
    check({ role: "Admin", isAuthenticated: true, loading: true }, "Admin");
    expect(screen.getByText("Loading...")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
    check({ role: "Admin", isAuthenticated: false, loading: false }, ["Admin"]);
    expect(screen.getByText("Login")).toBeTruthy();
    expect(screen.queryByText("Secret")).toBeNull();
  });
});
