import { AuthContext } from "./AuthProvider.jsx";
import React, { useContext } from "react";
import { Navigate, useLocation } from "react-router-dom";

const ProtectedRoute = ({ children, requiredRole }) => {
  const { authData, guestTransitionTarget } = useContext(AuthContext);
  const location = useLocation();

  if (authData.loading) {
    return <div>Loading...</div>;
  }

  if (!authData.isAuthenticated) {
    return <Navigate to="/" replace />;
  }
  if (authData.isGuest && guestTransitionTarget && location.pathname !== guestTransitionTarget) return null;
  
  if (Array.isArray(requiredRole)) {
    if (!authData.role || !requiredRole.includes(authData.role)) {
      return <Navigate to="/error401" replace />;
    }
  } else if (requiredRole) { 
    if (authData.role !== requiredRole) {
      return <Navigate to="/error401" replace />;
    }
  }
  

  return children;
};

export default ProtectedRoute;
