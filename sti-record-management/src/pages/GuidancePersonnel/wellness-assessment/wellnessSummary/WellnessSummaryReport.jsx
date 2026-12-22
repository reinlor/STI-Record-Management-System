// client/src/wellnessSummary/WellnessSummaryReport.jsx

import React, { useEffect, useState, useContext, useRef, useCallback } from "react";
import axios from "axios";
import { AuthContext } from "../../../../AuthProvider.jsx";
import { Bar } from "react-chartjs-2";
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Title,
    Tooltip,
    Legend,
} from "chart.js";
import { ArrowLeft, RefreshCw, BarChart2, Download, ChevronLeft, ChevronRight } from "lucide-react";
import LoadingDots from "../../../../component/Loading";

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

export default function WellnessSummary({ onBack }) {
    const { authData } = useContext(AuthContext);
    const [summaries, setSummaries] = useState([]);
    const [selected, setSelected] = useState(null); // surveyName
    const [detail, setDetail] = useState(null);
    const [rawResponses, setRawResponses] = useState([]);
    const [expandedQuestion, setExpandedQuestion] = useState(null);
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 5;
    const [loading, setLoading] = useState(false);
    const [loadingDetail, setLoadingDetail] = useState(false);
    const [error, setError] = useState(null);
    const [isExporting, setIsExporting] = useState(false)
    const [aiInterpretations, setAiInterpretations] = useState({});
    const detailRequestRef = useRef({ id: 0, controller: null });
    const aiRequestKeysRef = useRef(new Set());
    const exportInFlightRef = useRef(false);

    const fetchSummaries = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await axios.get("/summary/getAll");
            setSummaries(res.data.summaries || []);
        } catch (err) {
            console.error(err);
            setError("Failed to load summaries");
        } finally {
            setLoading(false);
        }
    };

    const fetchDetail = async (surveyName) => {
        detailRequestRef.current.controller?.abort();
        const controller = new AbortController();
        const requestId = detailRequestRef.current.id + 1;
        detailRequestRef.current = { id: requestId, controller };
        setSelected(surveyName);
        setDetail(null);
        setRawResponses([]);
        setAiInterpretations({});
        aiRequestKeysRef.current.clear();
        setLoadingDetail(true);
        setError(null);
        setExpandedQuestion(null);
        setCurrentPage(1);
        try {
            const res = await axios.get(`/summary/get/${encodeURIComponent(surveyName)}`, { signal: controller.signal });
            if (detailRequestRef.current.id !== requestId) return;
            setDetail(res.data);

            // Fetch raw responses (assuming new endpoint /summary/getRaw/:surveyName)
            const rawRes = await axios.get(`/summary/getRaw/${encodeURIComponent(surveyName)}`, { signal: controller.signal });
            if (detailRequestRef.current.id !== requestId) return;
            setRawResponses(rawRes.data.responses || []);
        } catch (err) {
            if (detailRequestRef.current.id === requestId && err?.code !== "ERR_CANCELED" && err?.name !== "CanceledError") {
                console.error(err);
                setError("Failed to load survey details");
            }
        } finally {
            if (detailRequestRef.current.id === requestId) setLoadingDetail(false);
        }
    };

    const clearSurveyDetail = () => {
        detailRequestRef.current.id += 1;
        detailRequestRef.current.controller?.abort();
        detailRequestRef.current.controller = null;
        setSelected(null);
        setDetail(null);
        setRawResponses([]);
        setAiInterpretations({});
        aiRequestKeysRef.current.clear();
        setLoadingDetail(false);
    };

    useEffect(() => () => {
        detailRequestRef.current.id += 1;
        detailRequestRef.current.controller?.abort();
    }, []);

    const downloadPDF = async () => {
        if (exportInFlightRef.current) return;
        exportInFlightRef.current = true;
        setIsExporting(true);
        setError(null);
        const element = document.getElementById("survey-detail");
        const originalExpanded = expandedQuestion;
        try {
            if (!element) throw new Error("Survey details are unavailable for PDF export.");
            setExpandedQuestion(null);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([
                import("jspdf"),
                import("html2canvas-pro"),
            ]);
            const canvas = await html2canvas(element, { scale: 2, useCORS: true });
            const imgData = canvas.toDataURL("image/png");
            const pdf = new jsPDF("p", "mm", "a4");
            const pdfWidth = pdf.internal.pageSize.getWidth();
            const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
            pdf.addImage(imgData, "PNG", 0, 0, pdfWidth, pdfHeight);
            pdf.save(`${detail.surveyName}_summary.pdf`);
        } catch (err) {
            console.error("Failed to export wellness summary PDF:", err);
            setError("Failed to export PDF. Please try again.");
        } finally {
            setExpandedQuestion(originalExpanded);
            exportInFlightRef.current = false;
            setIsExporting(false);
        }
    };

    const getPaginatedResponses = (question) => {
        const questionResponses = rawResponses.map((resp) => ({
            studentId: resp.studentId,
            answer: resp.responses.find((r) => r.question === question)?.selectedAnswer || "N/A",
        }));
        const start = (currentPage - 1) * itemsPerPage;
        const end = start + itemsPerPage;
        return {
            paginated: questionResponses.slice(start, end),
            totalPages: Math.ceil(questionResponses.length / itemsPerPage),
        };
    };

    const getTextSummary = (q) => {
        if (!q.percentages) return "No percentage data available.";
        const sorted = Object.entries(q.percentages).sort(([, a], [, b]) => b - a);
        let summary = `Response Distribution (out of ${q.totalResponses} total responses):\n`;
        sorted.forEach(([option, percent]) => {
            summary += `- ${option}: ${percent}%\n`;
        });
        summary += `\nThis distribution highlights the common responses among students, with the top response being "${sorted[0][0]}" at ${sorted[0][1]}%. `;
        if (sorted[1]) {
            summary += `The next most common is "${sorted[1][0]}" at ${sorted[1][1]}%. `;
        }
        summary += `These patterns provide context on overall student sentiment for this question.`;
        if (aiInterpretations[q.question]) {
            summary += `\n\nAI Interpretation and Recommendations (based on common responses):\n${aiInterpretations[q.question]}`;
        }
        return summary;
    };

    useEffect(() => {
        fetchSummaries();
    }, []);

    const fetchAIInterpretation = useCallback(async (question, stats) => {
        const surveyName = detail?.surveyName;
        const requestId = detailRequestRef.current.id;
        const requestKey = `${surveyName}:${question}`;
        if (aiRequestKeysRef.current.has(requestKey)) return;
        aiRequestKeysRef.current.add(requestKey);
        try {
            const res = await axios.post("/api/gemini/interpret", {
                question,
                stats,
            });
            if (detailRequestRef.current.id === requestId && selected === surveyName) {
                setAiInterpretations(prev => ({ ...prev, [question]: res.data.interpretation }));
            }
        } catch {
            aiRequestKeysRef.current.delete(requestKey);
            if (detailRequestRef.current.id === requestId && selected === surveyName) {
                setAiInterpretations(prev => ({ ...prev, [question]: "AI interpretation unavailable." }));
            }
        }
    }, [detail?.surveyName, selected]);

    useEffect(() => {
        if (detail?.questions && !authData?.isGuest) {
            detail.questions.forEach(q => {
                if (!aiInterpretations[q.question]) {
                    fetchAIInterpretation(q.question, q.percentages);
                }
            });
        }
    }, [detail, authData?.isGuest, selected, aiInterpretations, fetchAIInterpretation]);

    return (
        <div className="bg-gray-100 h-full">
            <div className="bg-white rounded-lg shadow-lg p-4 h-full">
                {/* Header */}
                <div className="flex items-center gap-3 mb-6">
                    <button
                        onClick={onBack}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0172bd] shadow hover:bg-blue-500 transition text-white font-semibold text-base mr-3 cursor-pointer"
                    >
                        <ArrowLeft className="w-5 h-5" /> Back
                    </button>
                    <h2 className="text-2xl md:text-3xl font-bold text-gray-800">
                        Wellness Survey Summaries
                    </h2>
                </div>

                {/* Loading + Error */}
                {loading && <LoadingDots />}
                {error && <p className="text-red-600">{error}</p>}

                {/* List of surveys */}
                {!selected && !loading && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                        {summaries.length === 0 && (
                            <p className="text-gray-500">No survey submissions yet.</p>
                        )}
                        {summaries.map((s) => (
                            <div
                                key={s.surveyName}
                                className="p-6 bg-white rounded-2xl shadow hover:shadow-lg transition cursor-pointer flex flex-col justify-between"
                            >
                                <div className="flex items-start gap-3">
                                    <BarChart2 className="text-[#0172bd] w-6 h-6" />
                                    <div>
                                        <h3 className="font-semibold text-lg text-gray-800">
                                            {s.surveyName}
                                        </h3>
                                        <p className="text-sm text-gray-500">
                                            Total submissions:{" "}
                                            <span className="font-medium">{s.totalSubmissions}</span>
                                        </p>
                                    </div>
                                </div>
                                <button
                                    onClick={() => fetchDetail(s.surveyName)}
                                    className="mt-6 px-4 py-2 rounded-lg bg-[#0172bd] text-white font-medium hover:bg-blue-500 transition w-full cursor-pointer"
                                >
                                    View Details
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                {/* Detailed survey view */}
                {selected && (
                    <div>
                        {/* Header for detail view */}
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 my-6">
                            <div>
                                <h3 className="text-xl md:text-2xl font-bold text-gray-800">
                                    {detail?.surveyName}
                                </h3>
                                <p className="text-sm text-gray-600">
                                    Total submissions:{" "}
                                    <span className="font-medium">{detail?.totalSubmissions}</span>
                                </p>
                            </div>
                            <div className="flex gap-3">
                                <button
                                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-200 hover:bg-gray-300 transition cursor-pointer"
                                    onClick={clearSurveyDetail}
                                >
                                    <ArrowLeft className="w-4 h-4" /> Back to List
                                </button>
                                <button
                                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-green-600 text-white hover:bg-green-700 transition disabled:opacity-50 cursor-pointer"
                                    onClick={() => fetchDetail(selected)}
                                    disabled={loadingDetail}
                                >
                                    <RefreshCw className="w-4 h-4" />
                                    {loadingDetail ? "Refreshing..." : "Refresh"}
                                </button>
                                <button
                                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-50 cursor-pointer"
                                    onClick={downloadPDF}
                                    disabled={loadingDetail || isExporting}
                                >
                                    <Download className="w-4 h-4" />
                                    {isExporting ? 'Downloading...' : 'Download Pdf'}
                                </button>
                            </div>
                        </div>

                        {/* Charts */}
                        <div id="survey-detail">
                            {(detail?.questions || []).map((q, idx) => {
                                const labels = Object.keys(q.counts || {});
                                const data = labels.map((l) => q.counts[l]);
                                const chartData = {
                                    labels,
                                    datasets: [
                                        {
                                            label: `${q.totalResponses} responses`,
                                            data,
                                            backgroundColor: [
                                                "#6366F1",
                                                "#10B981",
                                                "#F59E0B",
                                                "#EF4444",
                                                "#3B82F6",
                                                "#8B5CF6",
                                            ],
                                            borderRadius: 6,
                                        },
                                    ],
                                };
                                const options = {
                                    responsive: true,
                                    maintainAspectRatio: false,
                                    plugins: {
                                        legend: { display: false },
                                        title: { display: true, text: q.question, font: { size: 16 } },
                                    },
                                };

                                const { paginated, totalPages } = expandedQuestion === q.question
                                    ? getPaginatedResponses(q.question)
                                    : { paginated: [], totalPages: 0 };

                                return (
                                    <div
                                        key={idx}
                                        className="bg-white p-6 rounded-2xl shadow mb-8"
                                    >
                                        <div className="h-72 md:h-96">
                                            <Bar data={chartData} options={options} />
                                        </div>
                                        <div className="mt-4 text-sm text-gray-700">
                                            <p className="mt-2" style={{ whiteSpace: 'pre-line' }}>{getTextSummary(q)}</p>
                                        </div>
                                        <button
                                            onClick={() =>
                                                setExpandedQuestion(
                                                    expandedQuestion === q.question ? null : q.question
                                                )
                                            }
                                            className="mt-4 px-4 py-2 rounded-lg bg-gray-200 hover:bg-gray-300 transition text-sm font-medium cursor-pointer"
                                        >
                                            {expandedQuestion === q.question ? "Hide" : "View"} Individual Responses
                                        </button>
                                        {expandedQuestion === q.question && (
                                            <div className="mt-4 border-t pt-4">
                                                <div className="grid grid-cols-2 gap-4 font-bold text-gray-800 mb-2">
                                                    <div>Student ID</div>
                                                    <div>Selected Answer</div>
                                                </div>
                                                {paginated.map((item, itemIdx) => (
                                                    <div
                                                        key={itemIdx}
                                                        className="grid grid-cols-2 gap-4 py-2 border-b last:border-b-0 text-gray-700"
                                                    >
                                                        <div>{item.studentId}</div>
                                                        <div>{item.answer}</div>
                                                    </div>
                                                ))}
                                                <div className="flex justify-between mt-4">
                                                    <button
                                                        onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                                                        disabled={currentPage === 1}
                                                        className="flex items-center gap-2 px-3 py-1 rounded-lg bg-gray-200 hover:bg-gray-300 transition disabled:opacity-50 cursor-pointer"
                                                    >
                                                        <ChevronLeft className="w-4 h-4" /> Prev
                                                    </button>
                                                    <span>Page {currentPage} of {totalPages}</span>
                                                    <button
                                                        onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                                                        disabled={currentPage === totalPages}
                                                        className="flex items-center gap-2 px-3 py-1 rounded-lg bg-gray-200 hover:bg-gray-300 transition disabled:opacity-50 cursor-pointer"
                                                    >
                                                        Next <ChevronRight className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}

                            {detail?.questions?.length === 0 && (
                                <p className="text-gray-500">No question stats available.</p>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
