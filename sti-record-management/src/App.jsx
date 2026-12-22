import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';

import LoginBeta from './login/LoginBeta.jsx';

import Loading from './component/Loading.jsx';
const GuidanceLayout = lazy(() => import('./layouts/AdminLayout.jsx'));
const GuidanceDashboard = lazy(() => import('./pages/GuidancePersonnel/dashboard/Dashboard.jsx'));
const GuidanceStudentRecords = lazy(() => import('./pages/GuidancePersonnel/student-records/StudentList.jsx'));
const GuidanceStudentCases = lazy(() => import('./pages/GuidancePersonnel/student-cases/StudentCases.jsx'));
const GuidanceReferralForm = lazy(() => import('./pages/GuidancePersonnel/referral-form/ReferralForm.jsx'));
const GuidanceReferralFormHistory = lazy(() => import('./pages/GuidancePersonnel/referral-form/ReferralFormHistory.jsx'));
const GuidanceRequestSlip = lazy(() => import('./pages/GuidancePersonnel/request-slip/RequestSlip.jsx'));
const GuidanceRequestSlipHistory = lazy(() => import('./pages/GuidancePersonnel/request-slip/RequestSlipHistory.jsx'));
const GuidanceUsers = lazy(() => import('./pages/GuidancePersonnel/users/Users.jsx'));
const GuidanceBackNRestore = lazy(() => import('./pages/GuidancePersonnel/backup-and-restore/BackupNRestore.jsx'));
const GuidanceWellnessGeneration = lazy(() => import('./pages/GuidancePersonnel/wellness-assessment/WellnessAssessment.jsx'));
const GuidanceContentManagement = lazy(() => import('./pages/GuidancePersonnel/content-management/ContentManagement.jsx'));
const GuidanceNotificationPage = lazy(() => import('./component/GuidanceNotificationPage.jsx'));
const GuidanceOffenses = lazy(() => import('./pages/GuidancePersonnel/offenses/OffensesList.jsx'));
const AuditLog = lazy(() => import('./pages/GuidancePersonnel/audit-log/AuditLog.jsx'));
const StudentHomepage = lazy(() => import('./pages/Student/StudentHomepage.jsx'));
const TeacherHomepage = lazy(() => import('./pages/Teacher/TeacherHomepage.jsx'));

// What the helly yow bat di to naka define       -renlor (genuine question)
import './App.css'  // <- originally nakatangal   -renlor
import AuthProvider from './AuthProvider.jsx';
import ProtectedRoute from './ProtectedRoute.jsx';
import PageNotFound from './pages/Others/PageNotFound.jsx';
import UnauthorizeAccess from './pages/Others/UnauthorizeAccess.jsx';

function App() {

  return (
    <Router>
      <AuthProvider>
        <Suspense fallback={<Loading />}>
          <Routes>
            {/* Public Routes */}
            <Route path="/" element={<LoginBeta />} />
            <Route path="/login" element={<LoginBeta />} />

            {/* Guidance Personnel */}
            <Route path='/guidance' element={<ProtectedRoute requiredRole={["Admin", "Disciplinary", "Super Admin"]}><GuidanceLayout /></ProtectedRoute>}>
              <Route index element={<GuidanceDashboard />} />
              <Route path="student-records" element={<GuidanceStudentRecords />} />
              <Route path="student-cases" element={<GuidanceStudentCases />} />
              <Route path="users" element={<GuidanceUsers />} />
              <Route path="request-slip" element={<GuidanceRequestSlip />} />
              <Route path="request-slip-history" element={<GuidanceRequestSlipHistory />} />
              <Route path="referral-form" element={<GuidanceReferralForm />} />
              <Route path="referral-form-history" element={<GuidanceReferralFormHistory />} />
              <Route path="back-n-restore" element={<GuidanceBackNRestore />} />
              <Route path="backup-and-restore" element={<GuidanceBackNRestore />} />
              <Route path="wellness" element={<GuidanceWellnessGeneration />} />
              <Route path="content-management" element={<GuidanceContentManagement />} />
              <Route path="notifications" element={<GuidanceNotificationPage />} />
              <Route path="offenses" element={<GuidanceOffenses />} />
              <Route path="audit-log" element={<AuditLog />} />
            </Route>

            {/* Protected Student Routes */}
            <Route path='/pupil' element={<ProtectedRoute requiredRole="Student"><StudentHomepage /></ProtectedRoute>} />

            {/* Protected Teacher Routes */}
            <Route path='/educator' element={<ProtectedRoute requiredRole="Teacher"><TeacherHomepage /></ProtectedRoute>} />

            {/* 404 Not Found */}
            <Route path="*" element={<PageNotFound />} />
            <Route path="/error401" element={<UnauthorizeAccess />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </Router>
  );
}

export default App
