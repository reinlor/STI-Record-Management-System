import { useEffect, useMemo, useState, useContext, useRef } from "react";
import axios from "axios";
import { AuthContext } from "../../../AuthProvider.jsx";

import StatCard from "./blocks/StatCard";
import ViolationFrequency from "./blocks/ViolationFrequency";
import RequestTypeFrequency from "./blocks/RequestTypeFrequency";
import Leaderboard from "./blocks/Leaderboard";
import Loading from "../../../component/Loading";
import SummaryReport from "./blocks/SummaryReport";
import ModuleShortcuts from "./blocks/ModuleShortcuts";
import TodoList from "./blocks/TodoList";

const App = () => {
    const { authData } = useContext(AuthContext);
    const [isLoading, setIsLoading] = useState(true);
    const [allData, setAllData] = useState([]);
    const [slipData, setSlipData] = useState([]);
    const [schoolYear, setSchoolYear] = useState("");
    const [availableYears, setAvailableYears] = useState([]);
    const inFlightRef = useRef(false);
    const [counters, setCounters] = useState({
        students: 0,
        cases: 0,
        pendingSlips: 0,
        pendingForms: 0,
        onGoingCases: 0,
        today: {
            pendingSlips: 0,
            pendingForms: 0,
            onGoingCases: 0,
        },
    });
    const requestGenerationRef = useRef(0);

    // 🔹 Listen to chartData collection (studentCase + slip-n-pass)
    useEffect(() => {
        setIsLoading(true);
        let active = true;
        const generation = ++requestGenerationRef.current;
        const fetchDashboard = async (force = false) => {
            if (!active || inFlightRef.current || (!force && document.visibilityState === "hidden")) return;
            inFlightRef.current = true;
            try {
                const [chartsResponse, countersResponse] = await Promise.all([
                    axios.get("/chartData/retrieve"),
                    axios.get("/chartData/counters"),
                ]);
                if (!active || generation !== requestGenerationRef.current) return;
                const charts = Array.isArray(chartsResponse.data) ? chartsResponse.data : [];
                const caseData = charts.find((item) => item.id === "studentCase")?.data;
                const requestData = charts.find((item) => item.id === "slip-n-pass")?.data;
                const cases = Array.isArray(caseData) ? caseData : [];
                const requests = Array.isArray(requestData) ? requestData : [];
                setAllData(cases);
                setSlipData(requests);
                const years = [...new Set(cases.map((item) => item.schoolYear).filter(Boolean))];
                setAvailableYears(years);
                setSchoolYear((current) => current || years[0] || "");
                setCounters((current) => ({ ...current, ...(countersResponse.data || {}) }));
            } catch (error) {
                if (active && generation === requestGenerationRef.current) console.error("Error fetching guidance dashboard:", error);
            } finally {
                if (active && generation === requestGenerationRef.current) {
                    inFlightRef.current = false;
                    setIsLoading(false);
                }
            }
        };
        void fetchDashboard(true);
        const interval = authData?.isGuest ? null : setInterval(() => { void fetchDashboard(); }, 60000);
        const onVisibilityChange = () => { if (document.visibilityState === "visible") void fetchDashboard(); };
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
            active = false;
            inFlightRef.current = false;
            if (interval) clearInterval(interval);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            requestGenerationRef.current += 1;
        };
    }, [authData?.isGuest, authData?.uid, authData?.user?.uid]);


    const leaderboardData = useMemo(() => {
        if (!allData.length || !schoolYear) return [];
        const violationCounts = {};
        allData
            .filter((entry) => entry.schoolYear === schoolYear)
            .forEach(({ sid, name, section }) => {
                if (!violationCounts[sid]) violationCounts[sid] = { sid, name, section, violations: 0 };
                violationCounts[sid].violations += 1;
            });
        return Object.values(violationCounts)
            .sort((a, b) => b.violations - a.violations)
            .slice(0, 10);
    }, [allData, schoolYear]);

    // 🔹 Determine urgency levels based on NEW thresholds
    const getUrgencyLevel = (count) => {
        if (count === 0) return { urgency: "empty", note: "No pending items." };
        if (count >= 1 && count <= 5) return { urgency: "normal", note: "Normal activity." };
        if (count >= 6 && count <= 12) return { urgency: "warning", note: "Growing queue — check soon." };
        if (count >= 13 && count <= 20) return { urgency: "high", note: "High load — needs attention." };
        if (count >= 21) return { urgency: "critical", note: "Critical load— immediate attention required." };
    };

    const slipUrgency = getUrgencyLevel(counters.pendingSlips);
    const formUrgency = getUrgencyLevel(counters.pendingForms);
    const casesUrgency = getUrgencyLevel(counters.onGoingCases);

    if (isLoading) return <Loading />;

    return (
        <div className="bg-[#f3f4f6] p-4 h-full space-y-4 overflow-auto">
            {/* Stat Cards with Enhanced Color Coding */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
                <StatCard
                    title="No of Students"
                    value={counters.students}
                    note="Student Records"
                    to="/guidance/student-records"
                    urgency="empty"
                />
                <StatCard
                    title="No of Cases"
                    value={counters.cases}
                    note="Student Cases"
                    to="/guidance/student-cases"
                    urgency="empty"
                />
                <StatCard
                    title="On-going Cases"
                    value={counters.onGoingCases}
                    note={casesUrgency.note}
                    to="/guidance/student-cases"
                    urgency={casesUrgency.urgency}
                    todayCount={counters?.today?.onGoingCases ?? 0}
                />
                <StatCard
                    title="Pending Slips"
                    value={counters.pendingSlips}
                    note={slipUrgency.note}
                    to="/guidance/request-slip"
                    urgency={slipUrgency.urgency}
                    todayCount={counters?.today?.pendingSlips ?? 0}
                />
                <StatCard
                    title="Pending Forms"
                    value={counters.pendingForms}
                    note={formUrgency.note}
                    to="/guidance/referral-form"
                    urgency={formUrgency.urgency}
                    todayCount={counters?.today?.pendingForms ?? 0}
                />
            </div>

            {/* Main Dashboard Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Left Column */}
                <div className="lg:col-span-2 space-y-2 flex flex-col">
                    <ViolationFrequency allData={allData} />
                    <RequestTypeFrequency slipData={slipData} />
                    <div className="mt-auto pt-4">
                        <ModuleShortcuts />
                    </div>
                </div>

                {/* Right Column */}
                <div className="lg:col-span-1 space-y-4">
                    <TodoList counters={counters} />
                    <Leaderboard
                        leaderboardData={leaderboardData}
                        schoolYear={schoolYear}
                        availableYears={availableYears}
                        onChangeYear={setSchoolYear}
                    />
                    <SummaryReport
                        allData={allData}
                        slipData={slipData}
                        leaderboardData={leaderboardData}
                    />
                </div>
            </div>
        </div>
    );
};

export default App;
