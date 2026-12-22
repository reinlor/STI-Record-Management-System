import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import App from "../../src/App.jsx";

vi.mock("../../src/AuthProvider.jsx", () => ({ default: ({ children }) => children }));
vi.mock("../../src/ProtectedRoute.jsx", () => ({ default: ({ children }) => children }));
vi.mock("../../src/layouts/AdminLayout.jsx", async () => {
  const { Outlet } = await import("react-router-dom");
  return { default: () => <Outlet /> };
});
vi.mock("../../src/pages/GuidancePersonnel/content-management/ContentManagement.jsx", () => ({ default: () => <div>Content Management Screen</div> }));
vi.mock("../../src/pages/GuidancePersonnel/users/Users.jsx", () => ({ default: () => <div>Users Screen</div> }));
vi.mock("../../src/pages/GuidancePersonnel/backup-and-restore/BackupNRestore.jsx", () => ({ default: () => <div>Backup and Restore Screen</div> }));

afterEach(() => cleanup());

describe("App guidance route smoke checks", () => {
  it.each([
    ["/guidance/content-management", "Content Management Screen"],
    ["/guidance/users", "Users Screen"],
    ["/guidance/backup-and-restore", "Backup and Restore Screen"],
  ])("renders %s", async (path, expectedScreen) => {
    window.history.pushState({}, "", path);
    render(<App />);
    expect(await screen.findByText(expectedScreen)).toBeTruthy();
  });
});
