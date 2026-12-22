import React, { createContext, useState, useEffect, useRef, useCallback } from "react";
import { signOut, onAuthStateChanged, onIdTokenChanged, browserLocalPersistence, setPersistence } from "firebase/auth";
import { auth } from "./firebaseClient";
import axios from "axios";
import { useNavigate } from "react-router-dom";

export const AuthContext = createContext(null);
const SESSION_TIMEOUT = 100 * 60 * 1000;

const EMPTY_AUTH_STATE = {
  user: null,
  role: null,
  uid: null,
  displayName: null,
  isAuthenticated: false,
  loading: false,
  error: null,
};

const AuthProvider = ({ children }) => {
  const [authData, setAuthData] = useState({
    ...EMPTY_AUTH_STATE,
    loading: true,
  });

  const [toast, setToast] = useState({ show: false, message: "", type: "", notif: null });
  const [showTimeoutModal, setShowTimeoutModal] = useState(false);
  const activityTimer = useRef(null);
  const requestIdRef = useRef(0);
  const loginSeqRef = useRef(0);
  const inFlightProfileRef = useRef(null);
  const authenticatedUidRef = useRef(null);
  const activeRef = useRef(true);
  const navigate = useNavigate();

  const resetInactivityTimer = useCallback(() => {
    clearTimeout(activityTimer.current);
    activityTimer.current = setTimeout(() => {
      setShowTimeoutModal(true);
      logout();
    }, SESSION_TIMEOUT);
  }, []);

  const setupActivityListeners = useCallback(() => {
    ["mousemove", "keydown", "click", "scroll"].forEach((e) =>
      window.addEventListener(e, resetInactivityTimer)
    );
    resetInactivityTimer();
  }, [resetInactivityTimer]);

  const cleanupActivityListeners = useCallback(() => {
    ["mousemove", "keydown", "click", "scroll"].forEach((e) =>
      window.removeEventListener(e, resetInactivityTimer)
    );
    clearTimeout(activityTimer.current);
  }, [resetInactivityTimer]);

  const clearAuthError = useCallback(() => {
    loginSeqRef.current = requestIdRef.current;
    setAuthData((prev) => (prev.error ? { ...prev, error: null } : prev));
  }, []);

  const refreshUserProfile = useCallback(async (firebaseUser, options = {}) => {
    const {
      surfaceError = false,
      skipIfAuthenticated = false,
      reuseInFlight = false,
      source = surfaceError ? "login" : "background",
    } = options;

    if (!firebaseUser) {
      requestIdRef.current += 1;
      inFlightProfileRef.current = null;
      authenticatedUidRef.current = null;
      delete axios.defaults.headers.common["Authorization"];
      if (activeRef.current) {
        setAuthData({ ...EMPTY_AUTH_STATE });
      }
      cleanupActivityListeners();
      return null;
    }

    const uid = firebaseUser.uid;
    if (skipIfAuthenticated && authenticatedUidRef.current === uid) {
      return null;
    }

    const currentInFlight = inFlightProfileRef.current;
    if (currentInFlight && currentInFlight.uid === uid) {
      const canReuse = reuseInFlight || currentInFlight.seq > loginSeqRef.current;
      if (canReuse) {
        try {
          return await currentInFlight.promise;
        } catch (error) {
          if (surfaceError) throw error;
          return null;
        }
      }
    }

    const requestId = ++requestIdRef.current;
    const promise = (async () => {
      try {
        const token = await firebaseUser.getIdToken();
        if (!activeRef.current || requestId !== requestIdRef.current) return null;
        axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;

        const res = await axios.get("/user/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!activeRef.current || requestId !== requestIdRef.current) return null;

        const userInfo = res.data?.user;
        if (!userInfo || !userInfo.role) {
          const profileError = new Error("Unable to load your account profile.");
          profileError.isProfileError = true;
          throw profileError;
        }

        authenticatedUidRef.current = uid;
        setAuthData({
          user: userInfo,
          role: userInfo.role,
          uid: userInfo.uid || uid,
          displayName: userInfo.displayName,
          isAuthenticated: true,
          loading: false,
          error: null,
        });
        setupActivityListeners();
        return userInfo;
      } catch (error) {
        if (!activeRef.current || requestId !== requestIdRef.current) {
          if (surfaceError) throw error;
          return null;
        }

        authenticatedUidRef.current = null;
        delete axios.defaults.headers.common["Authorization"];
        cleanupActivityListeners();

        const message =
          error.response?.data?.error ||
          (error.isProfileError ? error.message : null) ||
          "Unable to load your account. Please sign in again.";

        setAuthData({
          ...EMPTY_AUTH_STATE,
          error: surfaceError ? message : null,
        });

        if (surfaceError) {
          const profileError = error.response ? error : Object.assign(new Error(message), { isProfileError: true, cause: error });
          throw profileError;
        }
        return null;
      } finally {
        if (inFlightProfileRef.current?.seq === requestId) {
          inFlightProfileRef.current = null;
        }
      }
    })();

    inFlightProfileRef.current = { uid, seq: requestId, source, promise };
    return promise;
  }, [cleanupActivityListeners, setupActivityListeners]);

  const login = (userData, userRole, displayName) => {
    authenticatedUidRef.current = userData?.uid || null;
    setAuthData({
      user: userData,
      role: userRole,
      uid: userData?.uid || null,
      displayName,
      isAuthenticated: true,
      loading: false,
      error: null,
    });
    setupActivityListeners();
  };

  const logout = async () => {
    try {
      await signOut(auth);
      await axios.post("/user/logout", {}, { withCredentials: true });

      await setPersistence(auth, browserLocalPersistence);
      await auth.signOut();
    } catch (err) {
      console.error("Logout error:", err);
    }

    requestIdRef.current += 1;
    inFlightProfileRef.current = null;
    authenticatedUidRef.current = null;
    delete axios.defaults.headers.common["Authorization"];
    cleanupActivityListeners();
    setAuthData({ ...EMPTY_AUTH_STATE });
  };

  // Session check
  useEffect(() => {
    activeRef.current = true;

    // Keep axios Authorization header in sync with Firebase ID token
    const unsubId = onIdTokenChanged(auth, async (user) => {
      if (!activeRef.current) return;
      if (user) {
        try {
          const token = await user.getIdToken();
          if (activeRef.current) axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;
        } catch (err) {
          if (activeRef.current) delete axios.defaults.headers.common["Authorization"];
        }
      } else if (activeRef.current) {
        delete axios.defaults.headers.common["Authorization"];
      }
    });

    // React to auth state changes and call /user/me
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (!activeRef.current) return;
      await refreshUserProfile(user, {
        surfaceError: false,
        skipIfAuthenticated: true,
        reuseInFlight: true,
        source: "background",
      });
    });

    return () => {
      activeRef.current = false;
      unsubId();
      unsubAuth();
      cleanupActivityListeners();
    };
  }, [cleanupActivityListeners, refreshUserProfile]);

  // Real-time notifications
  useEffect(() => {
    if (authData.role !== "Admin" && authData.role !== "Super Admin") return;
    let previousIds = null;
    let active = true;

    const showToastQueue = (() => {
      const queue = [];
      let showing = false;
      const delay = 3500;

      const process = () => {
        if (showing || queue.length === 0) return;
        showing = true;
        const notif = queue.shift();

        setToast({
          show: true,
          message: `${notif.from}: ${notif.subject}`,
          type: notif.collectionType,
          notif,
        });

        new Audio("/notification-sound.mp3").play().catch(() => { });

        setTimeout(() => {
          setToast({ show: false, message: "", type: "", notif: null });
          showing = false;
          setTimeout(process, delay);
        }, 4000);
      };

      return (notif) => {
        queue.push(notif);
        process();
      };
    })();

    const pollNotifications = async () => {
      try {
        const response = await axios.get("/notifications/guidance");
        if (!active) return;
        const notifications = response.data?.notifications || [];
        const currentIds = new Set(
          notifications.map((notif) => `${notif.collectionType}:${notif.notifID}`)
        );
        if (previousIds) {
          notifications
            .filter((notif) => !previousIds.has(`${notif.collectionType}:${notif.notifID}`))
            .forEach((notif) => showToastQueue(notif));
        }
        previousIds = currentIds;
      } catch (error) {
        console.error("Error fetching guidance notifications:", error);
      }
    };

    void pollNotifications();
    const interval = setInterval(() => { if (document.visibilityState !== "hidden") void pollNotifications(); }, 60000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [authData.role]);

  const handleToastClick = () => {
    if (!toast.notif) return;
    if (toast.type === "referral") navigate("/guidance/referral-form");
    else if (toast.type === "request") navigate("/guidance/request-slip");
    else if (toast.type === "cases") navigate("/guidance/student-cases");
    else if (toast.type === "records") navigate("/guidance/student-records");
    setToast({ show: false, message: "", type: "", notif: null });
  };

  return (
    <AuthContext.Provider value={{ authData, login, logout, refreshUserProfile, clearAuthError }}>
      {children}

      {/* Timeout Modal */}
      {showTimeoutModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-lg w-[90%] max-w-sm text-center animate-fadeIn">
            <h2 className="text-xl font-semibold mb-4 text-gray-900 dark:text-white">
              Session Timeout
            </h2>
            <p className="text-gray-600 dark:text-gray-300 mb-6">
              Your session expired due to inactivity. Please log in again.
            </p>
            <button
              onClick={() => setShowTimeoutModal(false)}
              className="bg-[#0172b9] text-white px-4 py-2 rounded-lg hover:bg-[#025f98] transition"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast.show && (
        <div
          onClick={handleToastClick}
          className="fixed bottom-6 left-6 bg-[#0B5793] hover:bg-[#0c6fbf] transition text-white px-5 py-3 rounded-2xl shadow-lg flex items-center gap-3 animate-slideUp z-[9999] cursor-pointer"
        >
          <span className="text-lg">🔔</span>
          <p className="text-sm font-medium">{toast.message}</p>
        </div>
      )}
    </AuthContext.Provider>
  );
};

export default AuthProvider;
