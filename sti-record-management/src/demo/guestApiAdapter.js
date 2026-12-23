import axios from "axios";
import { getGuestResponse } from "./mockData";

let installed = false;
let originalAdapter;
let originalFetch;
let warningPaths = new Set();

export const notifyGuestReadOnly = () => window.dispatchEvent(new CustomEvent("guest-read-only"));
const pathOf = (url) => {
  try { return new URL(url, window.location.origin).pathname + new URL(url, window.location.origin).search; }
  catch { return String(url || ""); }
};

export function installGuestApiAdapter() {
  if (installed) return;
  installed = true;
  originalAdapter = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    const method = (config.method || "get").toUpperCase();
    const url = config.url || "";
    if (method !== "GET" && method !== "HEAD") {
      notifyGuestReadOnly();
      const error = new Error("Guest Mode is read-only — changes aren't saved.");
      error.config = config;
      error.code = "GUEST_READ_ONLY";
      error.response = { data: { message: error.message }, status: 403, statusText: "Read Only", headers: {}, config };
      throw error;
    }
    const data = getGuestResponse(pathOf(url));
    if (data === undefined && import.meta.env.DEV && !warningPaths.has(url)) {
      warningPaths.add(url);
      console.warn(`[Guest Mode] No fixture for GET ${url}; returning an empty payload.`);
    }
    return { data: data ?? {}, status: 200, statusText: "OK", headers: {}, config };
  };

  originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const method = (init.method || input?.method || "GET").toUpperCase();
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (method !== "GET" && method !== "HEAD") {
      notifyGuestReadOnly();
      return new Response(JSON.stringify({ message: "Guest Mode is read-only — changes aren't saved." }), { status: 403, headers: { "Content-Type": "application/json" } });
    }
    const data = getGuestResponse(pathOf(url));
    if (data === undefined && import.meta.env.DEV && !warningPaths.has(url)) {
      warningPaths.add(url);
      console.warn(`[Guest Mode] No fixture for GET ${url}; returning an empty payload.`);
    }
    return new Response(JSON.stringify(data ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

export function removeGuestApiAdapter() {
  if (!installed) return;
  axios.defaults.adapter = originalAdapter;
  window.fetch = originalFetch;
  installed = false;
  warningPaths = new Set();
}
