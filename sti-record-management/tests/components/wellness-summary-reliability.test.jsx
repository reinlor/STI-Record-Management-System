import React, { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axios from "axios";
import WellnessSummary from "../../src/pages/GuidancePersonnel/wellness-assessment/wellnessSummary/WellnessSummaryReport.jsx";
import { AuthContext } from "../../src/AuthProvider.jsx";

const { captureFn, pdfConstructor } = vi.hoisted(() => ({ captureFn: vi.fn(), pdfConstructor: vi.fn() }));
vi.mock("react-chartjs-2", () => ({ Bar: () => <div>Chart</div> }));
vi.mock("chart.js", () => ({
  Chart: { register: vi.fn() }, CategoryScale: {}, LinearScale: {}, BarElement: {},
  Title: {}, Tooltip: {}, Legend: {},
}));
vi.mock("html2canvas-pro", () => ({ default: captureFn }));
vi.mock("jspdf", () => ({ default: pdfConstructor }));

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const renderReport = (strict = false) => {
  const report = <AuthContext.Provider value={{ authData: { isGuest: false } }}><WellnessSummary /></AuthContext.Provider>;
  return render(strict ? <StrictMode>{report}</StrictMode> : report);
};
const survey = (name, question = "Q") => ({
  surveyName: name, totalSubmissions: 1,
  questions: [{ question, counts: { Yes: 1 }, percentages: { Yes: 100 }, totalResponses: 1 }],
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("WellnessSummary async reliability", () => {
  it("keeps survey B selected when survey A resolves last", async () => {
    const a = deferred();
    const b = deferred();
    vi.mocked(axios.get).mockImplementation((url) => {
      if (url === "/summary/getAll") return Promise.resolve({ data: { summaries: [{ surveyName: "A" }, { surveyName: "B" }] } });
      if (url === "/summary/get/A") return a.promise;
      if (url === "/summary/get/B") return b.promise;
      if (url === "/summary/getRaw/B") return Promise.resolve({ data: { responses: [] } });
      return Promise.resolve({ data: { responses: [] } });
    });
    renderReport();
    await screen.findByText("A");
    fireEvent.click(screen.getAllByRole("button", { name: "View Details" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Back to List" }));
    fireEvent.click(screen.getAllByRole("button", { name: "View Details" })[1]);
    await act(async () => b.resolve({ data: survey("B") }));
    await screen.findByText("B");
    await act(async () => a.resolve({ data: survey("A") }));
    expect(screen.getByText("B")).toBeTruthy();
    expect(screen.queryByText("A", { selector: "h3" })).toBeNull();
  });

  it("does not duplicate AI interpretation requests under StrictMode reruns", async () => {
    vi.mocked(axios.get).mockImplementation((url) => {
      if (url === "/summary/getAll") return Promise.resolve({ data: { summaries: [{ surveyName: "A" }] } });
      if (url === "/summary/get/A") return Promise.resolve({ data: survey("A", "How are you?") });
      return Promise.resolve({ data: { responses: [] } });
    });
    vi.mocked(axios.post).mockResolvedValue({ data: { interpretation: "Looks good." } });
    renderReport(true);
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "View Details" }));
    await screen.findByText(/Response Distribution/);
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    expect(axios.post).toHaveBeenCalledWith("/api/gemini/interpret", {
      question: "How are you?", stats: { Yes: 100 },
    });
  });

  it.each(["resolve", "reject"])("holds export state until capture %s and restores expanded state", async (outcome) => {
    const capture = deferred();
    captureFn.mockReset().mockImplementation(() => capture.promise);
    pdfConstructor.mockReset().mockImplementation(function Pdf() {
      this.internal = { pageSize: { getWidth: () => 210 } };
      this.addImage = vi.fn(); this.save = vi.fn();
    });
    vi.mocked(axios.get).mockImplementation((url) => {
      if (url === "/summary/getAll") return Promise.resolve({ data: { summaries: [{ surveyName: "A" }] } });
      if (url === "/summary/get/A") return Promise.resolve({ data: survey("A") });
      return Promise.resolve({ data: { responses: [{ studentId: "S1", responses: [{ question: "Q", selectedAnswer: "Yes" }] }] } });
    });
    const view = renderReport();
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "View Details" }));
    await screen.findByText(/Response Distribution/);
    fireEvent.click(screen.getByRole("button", { name: "View Individual Responses" }));
    expect(await screen.findByText("S1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download Pdf" }));
    expect(await screen.findByText("Downloading...")).toBeTruthy();
    await waitFor(() => expect(captureFn).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Downloading..." }));
    expect(captureFn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("S1")).toBeNull();
    await act(async () => {
      if (outcome === "resolve") capture.resolve({ height: 100, width: 100, toDataURL: () => "data:image/png;base64,x" });
      else capture.reject(new Error("capture failed"));
      await capture.promise.catch(() => {});
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Download Pdf" })).toBeTruthy());
    expect(screen.getByText("S1")).toBeTruthy();
    if (outcome === "reject") expect(screen.getByText("Failed to export PDF. Please try again.")).toBeTruthy();
    view.unmount();
  });
});
