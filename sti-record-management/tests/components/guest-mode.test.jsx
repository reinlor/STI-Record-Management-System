import React, { useContext, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import axios from "axios";
import { onAuthStateChanged } from "firebase/auth";
import { onSnapshot } from "firebase/firestore";
import AuthProvider, { AuthContext } from "../../src/AuthProvider.jsx";
import LoginBeta from "../../src/login/LoginBeta.jsx";
import ProtectedRoute from "../../src/ProtectedRoute.jsx";
import Sidebar from "../../src/component/SideBar.jsx";
import Dashboard from "../../src/pages/GuidancePersonnel/dashboard/Dashboard.jsx";
import StudentList from "../../src/pages/GuidancePersonnel/student-records/StudentList.jsx";
import StudentDashboard from "../../src/pages/Student/module-content/StudentDashboard.jsx";
import ProfileView from "../../src/pages/Student/module-content/ProfileView.jsx";
import StudentViewRequest from "../../src/pages/Student/module-content/StudentViewRequest.jsx";
import TeacherDashboard from "../../src/pages/Teacher/content/TeacherDashboard.jsx";
import WellnessCheck from "../../src/pages/Student/module-content/WellnessCheck.jsx";
import SurveyForm from "../../src/pages/Student/module-content/SurveyForm.jsx";
import { setGuestState } from "../../src/demo/guestState.js";
import { installGuestApiAdapter, removeGuestApiAdapter } from "../../src/demo/guestApiAdapter.js";

vi.mock("react-chartjs-2", () => ({ Bar: () => null, Line: () => null }));

const store = new Map();
const dashboardByPath = {
  "/guidance": "Guidance Dashboard",
  "/educator": "Teacher Dashboard",
  "/pupil": "Student Dashboard",
};

function RouteContent() {
  const location = useLocation();
  return <main data-testid="route-content">{dashboardByPath[location.pathname] || location.pathname}</main>;
}

function GuestApp({ initialEntry = "/login", onPathChange } = {}) {
  function PathObserver() {
    const location = useLocation();
    useEffect(() => { onPathChange?.(location.pathname); }, [location.pathname]);
    return null;
  }

  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <PathObserver />
        <Routes>
          <Route path="/" element={<LoginBeta />} />
          <Route path="/login" element={<LoginBeta />} />
          <Route path="/guidance" element={<ProtectedRoute requiredRole={["Admin", "Disciplinary", "Super Admin"]}><RouteContent /></ProtectedRoute>} />
          <Route path="/educator" element={<ProtectedRoute requiredRole="Teacher"><RouteContent /></ProtectedRoute>} />
          <Route path="/pupil" element={<ProtectedRoute requiredRole="Student"><RouteContent /></ProtectedRoute>} />
          <Route path="/pupil/profile" element={<ProtectedRoute requiredRole="Student"><ProfileView /></ProtectedRoute>} />
          <Route path="/error401" element={<span>Access denied</span>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

function renderGuest(Component, role) {
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={{ authData: { isGuest: true, role, uid: `guest-demo-${role.toLowerCase()}`, user: { uid: `guest-demo-${role.toLowerCase()}`, role } } }}>
        <Component />
      </AuthContext.Provider>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  removeGuestApiAdapter();
  store.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Guest Mode access and isolation", () => {
  it.each([
    ["Admin", "Guidance / Admin", "Guidance Dashboard"],
    ["Teacher", "Teacher", "Teacher Dashboard"],
    ["Student", "Student", "Student Dashboard"],
  ])("enters %s from LoginBeta and renders its dashboard with GuestBanner", async (_role, buttonName, heading) => {
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
      void callback(null);
      return vi.fn();
    });
    render(<GuestApp />);
    fireEvent.click(await screen.findByRole("button", { name: buttonName }));
    expect((await screen.findByTestId("route-content")).textContent).toContain(heading);
    expect(screen.getByText(/Guest Mode \(Read-Only\)/)).toBeTruthy();
  });

  it("switches guest role and redirects to the selected role interface", async () => {
    setGuestState("Admin");
    render(<GuestApp />);
    const selector = await screen.findByRole("combobox", { name: "Switch guest role" });
    fireEvent.change(selector, { target: { value: "Student" } });
    expect((await screen.findByTestId("route-content")).textContent).toContain("Student Dashboard");
    expect(selector.value).toBe("Student");
  });

  it("switches cleanly from Student Profile -> Teacher -> Guidance/Admin -> Student without hitting unauthorized screens", async () => {
    setGuestState("Student");
    installGuestApiAdapter();
    const visitedPaths = [];
    render(<GuestApp initialEntry="/pupil/profile" onPathChange={(pathname) => visitedPaths.push(pathname)} />);
    expect(await screen.findByText(/Riley Quinn Example/)).toBeTruthy();

    const selector = screen.getByRole("combobox", { name: "Switch guest role" });
    fireEvent.change(selector, { target: { value: "Teacher" } });
    expect((await screen.findByTestId("route-content")).textContent).toContain("Teacher Dashboard");
    expect(screen.queryByText("Access denied")).toBeNull();

    fireEvent.change(selector, { target: { value: "Admin" } });
    expect((await screen.findByTestId("route-content")).textContent).toContain("Guidance Dashboard");
    expect(screen.queryByText("Access denied")).toBeNull();

    fireEvent.change(selector, { target: { value: "Student" } });
    expect((await screen.findByTestId("route-content")).textContent).toContain("Student Dashboard");
    expect(screen.queryByText("Access denied")).toBeNull();

    expect(visitedPaths).not.toContain("/error401");
    expect(visitedPaths).not.toContain("/unauthorized");
  });

  it("blocks direct manual navigation to a disallowed role URL when not switching via the banner", async () => {
    setGuestState("Student");
    render(<GuestApp initialEntry="/guidance" />);
    expect(await screen.findByText("Access denied")).toBeTruthy();
    expect(screen.queryByTestId("route-content")).toBeNull();
  });

  it("renders GuestBanner fixed at the top with --guest-banner-height and shows a non-blocking read-only toast away from bottom-left", async () => {
    setGuestState("Admin");
    render(<GuestApp initialEntry="/guidance" />);
    const banner = (await screen.findByText(/Guest Mode \(Read-Only\)/)).closest(".guest-mode-banner");
    expect(banner).toBeTruthy();
    expect(banner.className).toContain("fixed");
    expect(banner.className).toContain("top-0");
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue("--guest-banner-height")).toBe("44px");
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent("guest-read-only"));
    });
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toContain("Guest Mode is read-only");
    expect(toast.className).toContain("pointer-events-none");
    expect(toast.className).toContain("right-6");
    expect(toast.className).toContain("top-[calc(var(--guest-banner-height,0px)+1rem)]");
    expect(toast.className).not.toContain("bottom-");
    expect(toast.className).not.toContain("left-");
    const dismissButton = screen.getByRole("button", { name: "Dismiss notification" });
    expect(dismissButton.className).toContain("pointer-events-auto");
  });

  it("displays the full set of Guidance/Admin links in the Guest Mode sidebar", async () => {
    setGuestState("Admin");
    render(
      <MemoryRouter initialEntries={["/guidance"]}>
        <AuthProvider>
          <Sidebar />
        </AuthProvider>
      </MemoryRouter>
    );
    const expectedLabels = [
      "Dashboard",
      "Student Records",
      "Student Cases",
      "Users",
      "Request Slips",
      "Referral Forms",
      "Back Up and Restore",
      "Wellness Assessment",
      "Content Manager",
      "Audit Log",
      "Offenses List",
    ];
    for (const label of expectedLabels) {
      expect(await screen.findByText(label)).toBeTruthy();
    }
  });

  it("enforces role boundaries for guest users", () => {
    render(
      <AuthContext.Provider value={{ authData: { isGuest: true, isAuthenticated: true, role: "Student" } }}>
        <MemoryRouter initialEntries={["/admin-only"]}>
          <Routes>
            <Route path="/admin-only" element={<ProtectedRoute requiredRole="Admin"><span>Admin secrets</span></ProtectedRoute>} />
            <Route path="/error401" element={<span>Access denied</span>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(screen.getByText("Access denied")).toBeTruthy();
    expect(screen.queryByText("Admin secrets")).toBeNull();
  });

  it("exits Guest Mode, clears sessionStorage and removes the API interceptor", async () => {
    setGuestState("Admin");
    installGuestApiAdapter();
    render(<GuestApp />);
    await screen.findByRole("button", { name: "Exit Demo" });
    fireEvent.click(screen.getByRole("button", { name: "Exit Demo" }));
    await waitFor(() => expect(screen.getByPlaceholderText("you@example.com")).toBeTruthy());
    expect(store.has("sti-gorms-guest-mode")).toBe(false);
    expect(axios.defaults.adapter).not.toBeInstanceOf(Function);
  });
});

describe("Guest Mode network boundary", () => {
  it("lets a student open the fictional profile and survey without attempting a submission", async () => {
    installGuestApiAdapter();
    const readOnlyNotice = vi.fn();
    window.addEventListener("guest-read-only", readOnlyNotice);
    const profile = renderGuest(ProfileView, "Student");
    expect(await screen.findByText(/Riley Quinn Example/)).toBeTruthy();
    expect(screen.getByText("Non-binary")).toBeTruthy();
    expect(screen.getByText("123 Fictional Maple Lane, Sample City")).toBeTruthy();
    expect(screen.getAllByText("Jordan Example").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("jordan.guardian@example.edu")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(readOnlyNotice).toHaveBeenCalledTimes(1);
    profile.unmount();

    const wellness = renderGuest(() => <WellnessCheck setSelected={vi.fn()} />, "Student");
    fireEvent.click(await screen.findByRole("button", { name: "Answer Survey" }));
    wellness.unmount();
    renderGuest(() => <SurveyForm surveyName="Demo Student Wellness Check" />, "Student");
    expect(await screen.findByText("How manageable does your weekly workload feel?")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Very manageable" }));
    fireEvent.click(screen.getByRole("radio", { name: "Planning" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(readOnlyNotice).toHaveBeenCalledTimes(2);
    expect(axios.post).not.toHaveBeenCalled();
    window.removeEventListener("guest-read-only", readOnlyNotice);
  });

  it("mounts high traffic screens without fetch, XHR, or Firestore subscriptions", async () => {
    installGuestApiAdapter();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send");
    const intervalSpy = vi.spyOn(globalThis, "setInterval");
    vi.mocked(onSnapshot).mockClear();
    for (const [Component, role] of [
      [Dashboard, "Admin"], [StudentList, "Admin"], [StudentDashboard, "Student"],
      [ProfileView, "Student"], [StudentViewRequest, "Student"], [TeacherDashboard, "Teacher"],
    ]) {
      const view = renderGuest(Component, role);
      await act(async () => { await Promise.resolve(); });
      view.unmount();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSend).not.toHaveBeenCalled();
    expect(intervalSpy).not.toHaveBeenCalled();
    expect(onSnapshot).not.toHaveBeenCalled();
  });

  it("blocks POST, PUT, PATCH and DELETE in the guest adapter and shows the read-only notice", async () => {
    installGuestApiAdapter();
    function NoticeHarness() {
      const { authData } = useContext(AuthContext);
      const [notice, setNotice] = React.useState("");
      useEffect(() => {
        const listener = () => setNotice("Guest Mode is read-only — changes aren't saved.");
        window.addEventListener("guest-read-only", listener);
        return () => window.removeEventListener("guest-read-only", listener);
      }, []);
      return <div><span>{authData.role}</span><button onClick={async () => {
        for (const [method, url] of [["post", "/demo/post"], ["put", "/demo/put"], ["patch", "/demo/patch"], ["delete", "/demo/delete"]]) {
          try { await axios[method](url, {}); } catch (error) { expect(error.code).toBe("GUEST_READ_ONLY"); }
        }
      }}>Try guest writes</button><p>{notice}</p></div>;
    }
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send");
    render(<AuthContext.Provider value={{ authData: { role: "Student", isGuest: true } }}><NoticeHarness /></AuthContext.Provider>);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try guest writes" })); });
    expect(await screen.findByText(/Guest Mode is read-only/)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSend).not.toHaveBeenCalled();
  });
});

beforeEach(() => {
  sessionStorage.getItem = vi.fn((key) => store.get(key) || null);
  sessionStorage.setItem = vi.fn((key, value) => store.set(key, value));
  sessionStorage.removeItem = vi.fn((key) => store.delete(key));
});
