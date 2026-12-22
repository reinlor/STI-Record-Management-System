import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AuthProvider from "../../src/AuthProvider.jsx";
import { onAuthStateChanged, onIdTokenChanged } from "firebase/auth";

describe("AuthProvider", () => {
  it("renders children with safe default Firebase auth listeners", () => {
    render(<MemoryRouter><AuthProvider><span>Ready</span></AuthProvider></MemoryRouter>);
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(onAuthStateChanged).toHaveBeenCalled();
    expect(onIdTokenChanged).toHaveBeenCalled();
    expect(vi.mocked(onAuthStateChanged).mock.results[0].value).toEqual(expect.any(Function));
  });
});
