import React from 'react'
import { render } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import MyComponent from "./AuthProvider"
import { describe, it, vi } from "vitest"

vi.mock("firebase/auth", () => ({
    signOut: async () => {},
    onAuthStateChanged: () => () => {},
    onIdTokenChanged: () => () => {},
    browserLocalPersistence: {},
    setPersistence: async () => {},
}))

vi.mock("./firebaseClient", () => ({ auth: {} }))

describe("App", () => {
    it("Renders login persistence", () => {
        render(<MemoryRouter><MyComponent><span>Ready</span></MyComponent></MemoryRouter>)
    })

    it("Renders auth", () => {
        render(<MemoryRouter><MyComponent><span>Ready</span></MyComponent></MemoryRouter>)
    })
})
