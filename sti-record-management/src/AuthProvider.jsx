import React, { createContext, useState, useEffect, useRef, useCallback } from "react";
import { signOut, onAuthStateChanged, onIdTokenChanged, browserLocalPersistence, setPersistence } from "firebase/auth";
import { auth, initializeFirebase } from "./firebaseClient";
import axios from "axios";
import { getSharedNotificationRequest } from "./notificationRequests.js";
import { useNavigate } from "react-router-dom";
import { useLocation } from "react-router-dom";
import { clearGuestState, readGuestState, resolveGuestUser, setGuestState } from "./demo/guestState";
import { installGuestApiAdapter, removeGuestApiAdapter } from "./demo/guestApiAdapter";
import GuestBanner from "./component/GuestBanner.jsx";

export const AuthContext = createContext(null);
const SESSION_TIMEOUT = 100 * 60 * 1000;
const READ_ONLY_TOAST_MESSAGE = "Guest Mode is read-only — changes aren't saved.";
const TOAST_AUTO_DISMISS_MS = 2800;
const READ_ONLY_DEDUPE_MS = 1000;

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
  const initialGuest = readGuestState();
  const [authData, setAuthData] = useState({
    ...EMPTY_AUTH_STATE,
    ...(initialGuest.enabled ? { user: resolveGuestUser(initialGuest.role), role: initialGuest.role, uid: resolveGuestUser(initialGuest.role).uid, displayName: resolveGuestUser(initialGuest.role).displayName, isAuthenticated: true, isGuest: true } : {}),
    loading: !initialGuest.enabled,
  });

  const [toast, setToast] = useState({ show: false, message: "", type: "", notif: null });
  const [showTimeoutModal, setShowTimeoutModal] = useState(false);
  const activityTimer = useRef(null);
  const toastRef = useRef({ show: false, message: "", type: "", notif: null });
  const toastTimerRef = useRef(null);
  const notificationTimersRef = useRef(new Set());
  const notificationPollInFlightRef = useRef(false);
  const lastReadOnlyToastRef = useRef(0);
  const requestIdRef = useRef(0);
  const loginSeqRef = useRef(0);
  const inFlightProfileRef = useRef(null);
  const authenticatedUidRef = useRef(null);
  const activeRef = useRef(true);
  const navigate = useNavigate();
  const location = useLocation();
  const [guestTransitionTarget, setGuestTransitionTarget] = useState(null);
  const [guestBannerHeight, setGuestBannerHeight] = useState(0);
  useEffect(() => {
    if (guestTransitionTarget && location.pathname === guestTransitionTarget) setGuestTransitionTarget(null);
  }, [guestTransitionTarget, location.pathname]);
  useEffect(() => {
    if (!authData.isGuest) {
      setGuestBannerHeight(0);
      document.documentElement.style.setProperty("--guest-banner-height", "0px");
      return undefined;
    }
    const banner = document.querySelector(".guest-mode-banner");
    const measure = () => {
      if (!banner) return 44;
      const height = banner.getBoundingClientRect().height || banner.offsetHeight;
      return height > 0 ? height : 44;
    };
    const update = () => {
      const nextHeight = measure();
      setGuestBannerHeight(nextHeight);
      document.documentElement.style.setProperty("--guest-banner-height", `${nextHeight}px`);
    };
    update();
    if (typeof ResizeObserver === "undefined" || !banner) {
      window.addEventListener("resize", update);
      return () => {
        window.removeEventListener("resize", update);
        document.documentElement.style.setProperty("--guest-banner-height", "0px");
      };
    }
    const observer = new ResizeObserver(update);
    observer.observe(banner);
    return () => {
      observer.disconnect();
      document.documentElement.style.setProperty("--guest-banner-height", "0px");
    };
  }, [authData.isGuest]);

  const enterGuestMode = useCallback((role) => {
    setGuestState(role);
    installGuestApiAdapter();
    const user = resolveGuestUser(role);
    setAuthData({ user, role, uid: user.uid, displayName: user.displayName, isAuthenticated: true, isGuest: true, loading: false, error: null });
  }, []);
  const switchGuestRole = useCallback((role, target) => {
    if (!readGuestState().enabled) return;
    setGuestTransitionTarget(target);
    enterGuestMode(role);
    navigate(target, { replace: true });
  }, [enterGuestMode, navigate]);
  const exitGuestMode = useCallback(async () => {
    clearGuestState();
    removeGuestApiAdapter();
    // A guest reload deliberately skipped Firebase startup; restore it before exposing login.
    if (!auth) await initializeFirebase();
    setAuthData({ ...EMPTY_AUTH_STATE });
    navigate("/login", { replace: true });
  }, [navigate]);

  const dismissToast = useCallback(() => {
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = null;
    lastReadOnlyToastRef.current = 0;
    const cleared = { show: false, message: "", type: "", notif: null };
    toastRef.current = cleared;
    setToast(cleared);
  }, []);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    const onReadOnly = () => {
      const now = Date.now();
      const current = toastRef.current;
      if (current.show && !current.notif && current.message === READ_ONLY_TOAST_MESSAGE) {
        return;
      }
      if (now - lastReadOnlyToastRef.current < READ_ONLY_DEDUPE_MS) {
        return;
      }
      lastReadOnlyToastRef.current = now;
      setToast({ show: true, message: READ_ONLY_TOAST_MESSAGE, type: "", notif: null });
    };
    window.addEventListener("guest-read-only", onReadOnly);
    return () => window.removeEventListener("guest-read-only", onReadOnly);
  }, []);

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
    if (readGuestState().enabled) { exitGuestMode(); return; }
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

    const guest = readGuestState();
    if (guest.enabled) {
      installGuestApiAdapter();
      const user = resolveGuestUser(guest.role);
      setAuthData({ user, role: guest.role, uid: user.uid, displayName: user.displayName, isAuthenticated: true, isGuest: true, loading: false, error: null });
      return () => { activeRef.current = false; cleanupActivityListeners(); };
    }

    // Keep axios Authorization header in sync with Firebase ID token
    const unsubId = onIdTokenChanged(auth, async (user) => {
      if (!activeRef.current) return;
      if (user) {
        try {
          const token = await user.getIdToken();
          if (activeRef.current) axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;
        } catch {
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
    if (authData.isGuest || (authData.role !== "Admin" && authData.role !== "Super Admin")) return;
    let previousIds = null;
    let active = true;
    const notificationTimers = notificationTimersRef.current;
    const audioPlayers = new Set();
    const schedule = (callback, delay) => {
      const timer = setTimeout(() => {
        notificationTimers.delete(timer);
        if (active) callback();
      }, delay);
      notificationTimers.add(timer);
      return timer;
    };

    const showToastQueue = (() => {
      const queue = [];
      let showing = false;
      const delay = 3500;

      const process = () => {
        if (showing || queue.length === 0) return;
        showing = true;
        const notif = queue.shift();

        if (!active) return;
        setToast({
          show: true,
          message: `${notif.from}: ${notif.subject}`,
          type: notif.collectionType,
          notif,
        });

        const audio = new Audio("/notification-sound.mp3");
        audioPlayers.add(audio);
        audio.play().catch(() => { });

        schedule(() => {
          setToast({ show: false, message: "", type: "", notif: null });
          showing = false;
          audioPlayers.delete(audio);
          schedule(process, delay);
        }, 4000);
      };

      return (notif) => {
        queue.push(notif);
        process();
      };
    })();

    const pollNotifications = async (force = false) => {
      if (!active || notificationPollInFlightRef.current || (!force && document.visibilityState === "hidden")) return;
      notificationPollInFlightRef.current = true;
      try {
        const response = await getSharedNotificationRequest("/notifications/guidance");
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
      } finally {
        notificationPollInFlightRef.current = false;
      }
    };

    void pollNotifications(true);
    const interval = authData.isGuest ? null : setInterval(() => { void pollNotifications(); }, 60000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void pollNotifications();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      if (interval) clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      notificationTimers.forEach(clearTimeout);
      notificationTimers.clear();
      audioPlayers.forEach((audio) => { audio.pause(); audioPlayers.delete(audio); });
    };
  }, [authData.role, authData.uid, authData.user?.uid, authData.isGuest]);

  const handleToastClick = () => {
    if (!toast.notif) return;
    if (toast.type === "referral") navigate("/guidance/referral-form");
    else if (toast.type === "request") navigate("/guidance/request-slip");
    else if (toast.type === "cases") navigate("/guidance/student-cases");
    else if (toast.type === "records") navigate("/guidance/student-records");
    dismissToast();
  };

  useEffect(() => {
    if (!toast.show) return undefined;
    toastTimerRef.current = setTimeout(() => {
      setToast({ show: false, message: "", type: "", notif: null });
    }, TOAST_AUTO_DISMISS_MS);
    return () => {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    };
  }, [toast.show, toast.message]);

  return (
    <AuthContext.Provider value={{ authData, login, logout, refreshUserProfile, clearAuthError, isGuest: !!authData.isGuest, enterGuestMode, switchGuestRole, guestTransitionTarget, exitGuestMode }}>
      <div style={{ "--guest-banner-height": `${guestBannerHeight}px` }}>{children}</div>
      {authData.isGuest && <GuestBanner />}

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
          role="status"
          aria-live="polite"
          className="fixed top-[calc(var(--guest-banner-height,0px)+1rem)] right-6 pointer-events-none bg-[#0B5793] text-white px-5 py-3 rounded-2xl shadow-lg flex items-center gap-3 animate-slideUp z-[9999] max-w-[calc(100vw-3rem)]"
        >
          <span className="text-lg" aria-hidden="true">🔔</span>
          {toast.notif ? (
            <button
              type="button"
              onClick={handleToastClick}
              className="pointer-events-auto text-sm font-medium text-left cursor-pointer hover:underline"
            >
              {toast.message}
            </button>
          ) : (
            <p className="text-sm font-medium">{toast.message}</p>
          )}
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="pointer-events-auto ml-1 rounded-full px-1.5 py-0.5 text-sm leading-none text-white/80 hover:bg-white/20 hover:text-white cursor-pointer"
          >
            ×
          </button>
        </div>
      )}
    </AuthContext.Provider>
  );
};

export default AuthProvider;
