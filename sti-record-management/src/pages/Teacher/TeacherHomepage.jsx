import React, { useState, useEffect, useContext, useCallback } from "react";
import TeacherTopbar from "./modules/TeacherTopbar";
import ChangePasswordModal from "../../component/ChangePasswordModal.jsx";
import TeacherDashboard from "./content/TeacherDashboard.jsx";
import SubmitReferralForm from "./content/SubmitReferral";
import ViewRequest from "./content/ViewRequest";
import NotificationsPage from "../../component/NotificationPage.jsx";
import { AuthContext } from "../../AuthProvider";
import { toast } from "react-toastify";
import axios from "axios";
import { mockData } from "../../demo/mockData";

export default function TeacherHomepage() {
  const { authData, logout } = useContext(AuthContext);
  const [referralData, setReferralData] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isChangePasswordModalOpen, setIsChangePasswordModalOpen] = useState(false);

  const [selected, setSelected] = useState(() => {
    const savedPage = sessionStorage.getItem("selectedPage");

    return savedPage || "dashboard";
  });

  const setupRealtimeReferralListener = useCallback((teacherID) => {
    if (!teacherID) return () => { };

    if (authData?.isGuest) {
      setReferralData(mockData.referrals);
      setIsLoading(false);
      return () => {};
    }

    setIsLoading(true);
    let active = true;
    const fetchReferrals = async () => {
      try {
        const response = await axios.get(`/referral/get/employee/${encodeURIComponent(teacherID)}`);
        if (active) setReferralData(Array.isArray(response.data) ? response.data : []);
      } catch (error) {
        if (active) {
          setReferralData([]);
          if (error.response?.status !== 404) {
            console.error("Error fetching referral data:", error);
            toast.error("Failed to load referral data.");
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void fetchReferrals();
    const interval = setInterval(() => { if (document.visibilityState !== "hidden") void fetchReferrals(); }, 60000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [authData?.isGuest]);

  useEffect(() => {
    sessionStorage.setItem("selectedPage", selected);
  }, [selected]);

  useEffect(() => {
    if (!authData) {
      setIsLoading(false);
      return;
    }
    const teacherID = authData.user?.uid;

    // Set up the listener and store the unsubscribe function
    const unsubscribe = setupRealtimeReferralListener(teacherID);

    // Clean up the listener when the component unmounts or authData changes
    return () => unsubscribe();
  }, [authData, setupRealtimeReferralListener]);

  const handlePasswordChange = () => {
    toast.success("Password change successfully!");
    // NOTE: Replace with backend password change logic
  };

  const renderModule = () => {
    switch (selected) {
      case "dashboard":
        return <TeacherDashboard />;
      case "submit":
        // The onSuccess now simply closes the form or provides a success message, 
        // as data fetching is handled by the real-time listener in useEffect
        return authData && (
          <SubmitReferralForm
            teacher={authData}
            onSuccess={() => toast.success("Referral submitted successfully!")}
          />
        );
      case "view":
        return (
          <ViewRequest
            referralData={referralData}
            isLoading={isLoading}
          />
        );
      case "notifications":
        return authData && (
          <NotificationsPage uid={authData.user.uid} userType='teacher' />
        );
      default:
        return <TeacherDashboard />
    }
  };

  return (
    <div className="relative min-h-screen text-black bg-white bg-[url('/grid.svg')] bg-repeat">      <div className="sticky top-[var(--guest-banner-height,0px)] z-50">
        <TeacherTopbar
          selected={selected}
          setSelected={setSelected}
          onLogout={logout}
          onOpenChangePassword={() => setIsChangePasswordModalOpen(true)}
        />
      </div>
      <div className="px-0 w-full">
        {renderModule()}
      </div>
      <ChangePasswordModal
        isOpen={isChangePasswordModalOpen}
        onClose={() => setIsChangePasswordModalOpen(false)}
        onConfirmChange={handlePasswordChange}
      />
      <style>
        {`
          .animate-fade-in {
            animation: fadeIn 0.5s;
          }
          @keyframes fadeIn {
            from { opacity: 0; transform: translateY(20px);}
            to { opacity: 1; transform: translateY(0);}
          }
        `}
      </style>
    </div>
  );
}
