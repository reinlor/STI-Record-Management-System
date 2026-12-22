import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import axios from "axios";
import StudentDashboard from "../../src/pages/Student/module-content/StudentDashboard.jsx";
import ProfileView from "../../src/pages/Student/module-content/ProfileView.jsx";
import StudentViewRequest from "../../src/pages/Student/module-content/StudentViewRequest.jsx";
import TeacherDashboard from "../../src/pages/Teacher/content/TeacherDashboard.jsx";
import WellnessCheck from "../../src/pages/Student/module-content/WellnessCheck.jsx";
import SurveyForm from "../../src/pages/Student/module-content/SurveyForm.jsx";
import { toast } from "react-toastify";
import { AuthContext } from "../../src/AuthProvider.jsx";

const studentAuth = { user: { uid: "s-42", role: "Student" }, uid: "s-42", role: "Student", isAuthenticated: true, loading: false };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Firestore snapshot boundaries", () => {
  it("subscribes only to the four fixed student content documents and unsubscribes", () => {
    const view = render(<StudentDashboard />);
    const paths = vi.mocked(doc).mock.calls.map((call) => call.slice(1).join("/"));
    expect(paths).toEqual(["content/announcement", "content/wellness", "content/shsStudentHandbook", "content/collegeStudentHandbook"]);
    expect(onSnapshot).toHaveBeenCalledTimes(4);
    view.unmount();
    expect(vi.mocked(onSnapshot).mock.results.every((result) => typeof result.value === "function")).toBe(true);
  });
  it("subscribes to the authenticated student's profile document", () => {
    const view = render(<AuthContext.Provider value={{ authData: studentAuth }}><ProfileView /></AuthContext.Provider>);
    expect(doc).toHaveBeenCalledWith(expect.anything(), "students", "s-42");
    view.unmount();
    expect(onSnapshot).toHaveBeenCalled();
  });
  it("queries absent and incident requests only for the authenticated sid", () => {
    const view = render(<AuthContext.Provider value={{ authData: studentAuth }}><StudentViewRequest /></AuthContext.Provider>);
    expect(collection).toHaveBeenCalledWith(expect.anything(), "absentSlips");
    expect(collection).toHaveBeenCalledWith(expect.anything(), "incidentReport");
    expect(where).toHaveBeenCalledTimes(2);
    expect(where).toHaveBeenNthCalledWith(1, "sid", "==", "s-42");
    expect(where).toHaveBeenNthCalledWith(2, "sid", "==", "s-42");
    expect(query).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(onSnapshot).toHaveBeenCalledTimes(2);
  });
  it("teacher dashboard listens only to content/announcement and unsubscribes", () => {
    const view = render(<TeacherDashboard />);
    expect(doc).toHaveBeenCalledWith(expect.anything(), "content", "announcement");
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(vi.mocked(onSnapshot).mock.results[0].value).toHaveBeenCalledTimes(1);
  });
});

describe("wellness API content", () => {
  it("loads published survey content and renders the empty released list", async () => {
    vi.mocked(axios.get).mockImplementation(async (url) => url === "/exam/survey/getAll" ? { data: { surveys: {} } } : { data: { link: "" } });
    const { getByText } = render(<WellnessCheck setSelected={vi.fn()} />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith("/content/wellness/get"));
    expect(axios.get).toHaveBeenCalledWith("/exam/survey/getAll");
    expect(getByText("Wellness Check")).toBeTruthy();
    expect(getByText("Mind Check")).toBeTruthy();
  });
});




describe("student survey states", () => {
  vi.spyOn(toast, "error");
  it("shows an unreleased survey without exposing a submission form", async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { isReleased: false, questions: [] } });
    const { getByText, queryByRole } = render(<SurveyForm surveyName="Wellness" />);
    await waitFor(() => expect(getByText(/Please wait for the Survey to be Released/i)).toBeTruthy());
    expect(queryByRole("button", { name: "Submit" })).toBeNull();
  });
  it("submits the authenticated student's answer and displays a clean success state", async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { title: "Wellness", isReleased: true, questions: [{ category: "General", question: "How are you?", options: [{ answer: "Good", score: 1 }] }] } }).mockResolvedValueOnce({ data: { hasAnswered: false } });
    const { getByText, getByRole, findByText } = render(<SurveyForm surveyName="Wellness" />);
    await findByText("How are you?");
    fireEvent.click(getByText("Good"));
    fireEvent.click(getByRole("button", { name: "Submit" }));
    await findByText(/Thank you for completing the survey/i);
    expect(axios.post).toHaveBeenCalledWith("/exam-response/submit", { surveyName: "Wellness", studentId: "s-42", responses: [{ question: "How are you?", selectedAnswer: "Good", score: 1 }] });
  });
  it.each([400, 403, 409])("shows generic submission feedback for API status %s", async (status) => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { title: "Wellness", isReleased: true, questions: [{ question: "Ready?", options: ["Yes"] }] } }).mockResolvedValueOnce({ data: { hasAnswered: false } });
    vi.mocked(axios.post).mockRejectedValueOnce({ response: { status, data: { message: "private server detail" } } });
    const { getByText, getByRole, findByText } = render(<SurveyForm surveyName="Wellness" />);
    await findByText("Ready?");
    fireEvent.click(getByText("Yes"));
    fireEvent.click(getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Error submitting survey. Please try again."));
  });
});

