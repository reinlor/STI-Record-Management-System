import { GUEST_ADMIN_ACCESS } from "./guestState";

const stamp = "2026-12-18T09:30:00.000Z";
const schoolYear = "2026–2027 (sample)";
const fictionalStudents = [
  {
    id: "student-demo-001",
    uid: "guest-demo-student",
    sid: "STU-DEMO-001",
    studentProfile: {
      firstName: "Riley",
      middleName: "Quinn",
      lastName: "Example",
      nickname: "Ri",
      academicLevel: "Senior High School",
      program: "ICT",
      section: "12-A",
      gender: "Non-binary",
      birthday: "2008-05-14",
      nationality: "Filipino",
      religion: "No preference (sample)",
      status: "Single",
    },
    contactInfo: {
      email: "riley.example@example.edu",
      contactNo: "555-0101",
      homeNo: "555-0190",
      address: {
        currentAddress: "123 Fictional Maple Lane, Sample City",
        permanentAddress: "123 Fictional Maple Lane, Sample City",
        provincialAddress: "45 Demo Harbor Road, Example Province",
      },
    },
    familyBackground: {
      statusOfParent: "Married (sample)",
      address: "123 Fictional Maple Lane, Sample City",
      birthOrder: "First child (sample)",
      siblings: ["Alex Example (sample)"],
      guardian: {
        name: "Jordan Example",
        relation: "Aunt",
        contactNo: "555-0144",
        email: "jordan.guardian@example.edu",
      },
      emergency: {
        name: "Jordan Example",
        contactNo: "555-0144",
      },
    },
    educationalBackground: {
      likedSubject: "Computer Programming",
      leastSubject: "Sample History",
      extraCurricular: ["Coding Club (Sample)", "Peer Study Circle"],
      awards: ["Sample Academic Excellence"],
      elementary: {
        schoolName: "Maplewood Sample Elementary School",
        dateEnrolled: "2014–2020",
      },
      juniorHighSchool: {
        schoolName: "Harborview Demo Junior High School",
        dateEnrolled: "2020–2024",
      },
      seniorHighSchool: {
        schoolName: "STI Demo Academy (Sample Campus)",
        dateEnrolled: "2024–2026",
      },
      college: {
        schoolName: "Example Valley College (Sample Preview)",
        dateEnrolled: "2026–Present (Sample)",
      },
    },
    isArchived: false,
  },
  { id: "student-demo-002", uid: "student-demo-002", sid: "STU-DEMO-002", studentProfile: { firstName: "Morgan", middleName: "Avery", lastName: "Sample", academicLevel: "College", program: "BSIT", section: "2-B", gender: "Female", birthday: "2006-08-22" }, contactInfo: { email: "morgan.sample@example.edu", contactNo: "555-0102", address: { currentAddress: "78 Demo Oak Avenue, Sample City" } }, isArchived: false },
  { id: "student-demo-003", uid: "student-demo-003", sid: "STU-DEMO-003", studentProfile: { firstName: "Jamie", middleName: "Lee", lastName: "Fiction", academicLevel: "Senior High School", program: "ABM", section: "11-C", gender: "Male", birthday: "2009-02-10" }, contactInfo: { email: "jamie.fiction@example.edu", contactNo: "555-0103", address: { currentAddress: "92 Example Pine Street, Sample City" } }, isArchived: false },
];
const announcements = [
  { title: "Wellness Week opens Monday", description: "Visit the student commons for short workshops on study habits, sleep, and stress management. All activities use fictional demo information.", timeCreated: stamp },
  { title: "Library study hours", description: "The sample library schedule is extended until 6:00 PM this week.", timeCreated: "2026-12-16T12:00:00.000Z" },
];
const absentSlips = [
  { id: "slip-demo-001", sid: "guest-demo-student", studentName: "Riley Quinn Example", typeOfSlip: "Absent Slip", reason: "Fictional appointment example", status: "Approved", timeCreated: "2026-12-12T08:00:00.000Z" },
  { id: "slip-demo-002", sid: "guest-demo-student", studentName: "Riley Quinn Example", typeOfSlip: "Absent Slip", reason: "Sample wellness day request", status: "Pending", timeCreated: "2026-12-18T08:00:00.000Z" },
  { id: "slip-demo-003", sid: "student-demo-002", studentName: "Morgan Avery Sample", typeOfSlip: "Absent Slip", reason: "Fictional family errand request", status: "Pending", timeCreated: "2026-12-22T09:15:00.000Z" },
];
const incidentReports = [{ id: "incident-demo-001", sid: "guest-demo-student", studentName: "Riley Quinn Example", typeOfSlip: "Incident Report", narrativeReport: "Fictional classroom incident used for interface preview.", status: "In Progress", timeCreated: "2026-12-15T10:00:00.000Z" }];
const referrals = [{ id: "referral-demo-001", studentName: "Riley Quinn Example", sid: "STU-DEMO-001", teacherName: "Taylor Example", employeeID: "EMP-DEMO-001", subject: "Study support", reason: "Fictional referral for academic planning.", status: "Pending", timeCreated: "2026-12-20T09:30:00.000Z" }];
const cases = [{ id: "case-demo-001", sid: "STU-DEMO-002", name: "Morgan Avery Sample", studentName: "Morgan Avery Sample", programSection: "BSIT 2-B", priorityLevel: "Medium", caseType: "Academic support", status: "On-going", description: "Fictional ongoing case summary for screen preview.", timeCreated: "2026-12-19T09:30:00.000Z" }];
const surveys = [{ surveyName: "Demo Student Wellness Check", description: "Fictional sample survey for exploring the wellness screens.", isReleased: true, questions: [{ question: "How manageable does your weekly workload feel?", category: "Study habits", type: "multiple-choice", options: ["Very manageable", "Somewhat manageable", "I could use support"] }, { question: "Which study support would help you most?", category: "Study habits", type: "multiple-choice", options: ["Planning", "Quiet study space", "Peer group"] }] }];
const content = {
  announcement: { messages: announcements }, wellness: { link: "https://example.edu/demo/wellness" },
  shsStudentHandbook: { link: "https://example.edu/demo/shs-handbook" }, studentHandbook: { link: "https://example.edu/demo/student-handbook" }, collegeStudentHandbook: { link: "https://example.edu/demo/college-handbook" },
  schoolPeriod: { schoolYear, semester: "First Semester" }, program: { programs: ["ICT", "ABM", "BSIT"] }, strand: { strands: ["ICT", "ABM"] },
  violations: { violations: ["Classroom disruption (sample)", "Missed appointment (sample)"] }, offenses: { offenses: ["Sample attendance concern", "Sample conduct concern"] },
};
export const mockData = {
  user: { uid: "guest-demo-admin", role: "Admin", displayName: "Casey Sample (Guest)", email: "admin@example.edu", access: GUEST_ADMIN_ACCESS },
  students: fictionalStudents,
  absentSlips, incidentReports, referrals,
  cases,
  offenses: content.offenses.offenses,
  wellness: { content: [{ title: "Pause and reset", description: "Try a brief breathing break between study sessions." }], surveys, themes: ["Sample wellbeing"] },
  surveys,
  summary: [{ surveyName: surveys[0].surveyName, totalSubmissions: 18, totalResponses: 18, chartData: { labels: ["Often", "Sometimes", "Rarely"], values: [6, 9, 3] }, summary: { labels: ["Often", "Sometimes", "Rarely"], values: [6, 9, 3] }, questions: [{ question: "How manageable does your weekly workload feel?", totalResponses: 18, counts: { "Very manageable": 6, "Somewhat manageable": 9, "I could use support": 3 }, percentages: { "Very manageable": 33, "Somewhat manageable": 50, "I could use support": 17 } }] }],
  notifications: [{ notifID: "notif-demo-001", from: "Demo Guidance Desk", subject: "Sample notice", message: "This is fictional demo content.", isRead: false, collectionType: "referral" }],
  auditLogs: [{ id: "audit-demo-001", actor: "Casey Sample (Guest)", action: "Viewed demo dashboard", timestamp: stamp }],
  backupLogs: [{ id: "backup-demo-001", status: "Sample only", createdAt: "2026-12-17T02:00:00.000Z" }], backupSchedule: { schedule: "Weekly (sample)" },
  users: [{ uid: "guest-demo-teacher", displayName: "Taylor Example", email: "teacher@example.edu", role: "Teacher" }, { uid: "guest-demo-student", displayName: "Riley Quinn Example", email: "riley.example@example.edu", role: "Student" }],
  content,
};

function byPath(path) {
  const p = decodeURIComponent(path.split("?")[0]).replace(/\/$/, "");
  if (p === "/user/me") return { user: mockData.user };
  if (p === "/student") return mockData.students;
  if (/^\/student\/get\//.test(p)) return mockData.students[0];
  if (p === "/student/search") return mockData.students;
  if (p === "/student/check/email" || p.includes("/student/check/studentNumber/")) return { exists: false };
  if (p === "/slip/allSlips") return [...absentSlips, ...incidentReports];
  if (p === "/referral/getAll") return referrals;
  if (p.startsWith("/referral/get/employee/")) return referrals.filter((item) => item.employeeID === "EMP-DEMO-001");
  if (p === "/cases") return mockData.cases;
  if (p.startsWith("/cases/allViolations/")) return [];
  if (p === "/notifications/guidance" || p === "/notifications/self") return { notifications: mockData.notifications };
  if (p === "/chartData/retrieve") return [
    {
      id: "studentCase",
      data: cases.map((item) => ({
        sid: item.sid,
        name: item.name,
        section: item.programSection.split(" ")[1] || item.programSection,
        type: item.caseType,
        date: item.timeCreated,
        schoolYear,
      })),
    },
    {
      id: "slip-n-pass",
      data: [...absentSlips, ...incidentReports].map((item) => ({
        type: item.typeOfSlip,
        date: item.timeCreated,
        schoolYear,
      })),
    },
  ];
  if (p === "/chartData/counters") {
    const pendingSlips = absentSlips.filter((item) => item.status === "Pending").length;
    const pendingForms = referrals.filter((item) => item.status === "Pending").length;
    const onGoingCases = cases.filter((item) => item.status === "On-going").length;
    return {
      students: mockData.students.length,
      cases: cases.length,
      onGoingCases,
      pendingSlips,
      pendingForms,
      referrals: referrals.length,
      absentSlips: absentSlips.length,
      today: { pendingSlips: 1, pendingForms: 1, onGoingCases: 1 },
    };
  }
  if (p === "/user/audit-log") return mockData.auditLogs;
  if (p === "/user/") return mockData.users;
  if (p === "/backup/logs") return { logs: mockData.backupLogs };
  if (p === "/backup/schedule") return mockData.backupSchedule;
  if (p === "/exam/survey/getAll") return { surveys: Object.fromEntries(surveys.map((survey) => [survey.surveyName, survey])) };
  if (p.startsWith("/exam/survey/get/")) return surveys[0];
  if (p === "/exam/questions/databank") return { questions: surveys[0].questions };
  if (p === "/exam/theme/get") return mockData.wellness.themes;
  if (p.startsWith("/exam-response/check/")) return { hasAnswered: false };
  if (p === "/summary/getAll") return { summaries: mockData.summary };
  if (p.startsWith("/summary/getRaw/")) return { responses: [{ studentId: "STU-DEMO-001", responses: [{ question: "How manageable does your weekly workload feel?", selectedAnswer: "Somewhat manageable" }] }], data: [] };
  if (p.startsWith("/summary/get/")) return mockData.summary[0];
  if (p.startsWith("/content/")) {
    const key = p.slice("/content/".length).replace(/\/get$/, "");
    if (key === "getAll") return [
      { announcement: content.announcement },
      { wellnessContent: content.wellness },
      { studentHandbook: content.studentHandbook },
      { programStrand: { strand: content.strand.strands, program: content.program.programs } },
      { schoolPeriod: content.schoolPeriod },
      {}, {}, { wellness: content.wellness },
    ];
    if (key === "wellness") return content.wellness;
    if (key === "violations") return { violations: content.violations.violations };
    if (key === "offenses") return Object.fromEntries(content.offenses.offenses.map((item) => [item, {}]));
    if (key === "schoolPeriod") return content.schoolPeriod;
    return content[key] || {};
  }
  return undefined;
}

export function getGuestResponse(path) { return byPath(path); }
