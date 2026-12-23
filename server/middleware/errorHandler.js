const crypto = require("crypto");

function isFirestoreUnavailable(error) {
  return Boolean(
    error?.code === 14 ||
    error?.code === "unavailable" ||
    error?.code === "deadline-exceeded" ||
    error?.code === "ETIMEDOUT" ||
    error?.code === "ECONNRESET"
  );
}

function ensureRequestId(req, res) {
  const existing = req?.requestId
    || req?.headers?.["x-request-id"]
    || (typeof res?.getHeader === "function" ? res.getHeader("X-Request-Id") : undefined);
  const requestId = typeof existing === "string" && existing.trim()
    ? existing.trim()
    : crypto.randomUUID();
  if (req) req.requestId = requestId;
  if (typeof res?.setHeader === "function") {
    const current = typeof res.getHeader === "function" ? res.getHeader("X-Request-Id") : undefined;
    if (!current) res.setHeader("X-Request-Id", requestId);
  }
  return requestId;
}

function respondWithError(req, res, error, { fallbackStatus = 500 } = {}) {
  if (res.headersSent) return undefined;

  const requestId = ensureRequestId(req, res);
  const status = Number.isInteger(error?.statusCode)
    ? error.statusCode
    : Number.isInteger(error?.status)
      ? error.status
      : isFirestoreUnavailable(error)
        ? 503
        : fallbackStatus;

  if (status >= 500) {
    console.error("Request failed:", {
      name: error?.name,
      code: error?.code,
      requestId,
    });
  }

  const message = status === 503
    ? "The database is temporarily unavailable. Please try again shortly."
    : status >= 500
      ? "An unexpected server error occurred."
      : error?.message || "Request failed.";

  return res.status(status).json({
    error: message,
    status,
    requestId,
  });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  return respondWithError(req, res, error, { fallbackStatus: 500 });
}

module.exports = errorHandler;
module.exports.isFirestoreUnavailable = isFirestoreUnavailable;
module.exports.ensureRequestId = ensureRequestId;
module.exports.respondWithError = respondWithError;
