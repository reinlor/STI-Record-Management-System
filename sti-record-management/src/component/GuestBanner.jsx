import React, { useContext } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../AuthProvider.jsx";

const destinations = { Admin: "/guidance", Teacher: "/educator", Student: "/pupil" };

export default function GuestBanner() {
  const { authData, switchGuestRole, exitGuestMode } = useContext(AuthContext);
  const navigate = useNavigate();
  return (
    <div className="fixed top-0 left-0 right-0 z-[10000] min-h-10 bg-slate-900 text-white px-3 py-2 shadow-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs sm:text-sm">
        <span className="font-medium">Guest Mode (Read-Only) — Exploring fictional sample data. Changes are disabled.</span>
        <label className="flex items-center gap-2">
          <span className="sr-only">Switch guest role</span>
          <select aria-label="Switch guest role" value={authData.role === "Disciplinary" || authData.role === "Super Admin" ? "Admin" : authData.role} onChange={(event) => { const role = event.target.value; switchGuestRole(role); navigate(destinations[role], { replace: true }); }} className="rounded bg-white px-2 py-1 text-slate-900">
            <option value="Admin">Guidance</option><option value="Teacher">Teacher</option><option value="Student">Student</option>
          </select>
        </label>
        <button type="button" onClick={exitGuestMode} className="rounded border border-white/60 px-3 py-1 font-semibold hover:bg-white hover:text-slate-900">Exit Demo</button>
      </div>
    </div>
  );
}
