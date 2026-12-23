const axios = require("axios");

const MAX_INPUT_BYTES = 512 * 1024;
const MAX_ARRAY_ITEMS = 10000;
const MAX_MAP_KEYS = 200;

const SCHOOL_YEAR_RE = /^\d{4}\s*-\s*\d{4}$/;
const SAFE_LABEL_RE = /^[\p{L}\p{N} .,_/&()'-]{1,80}$/u;
const LONG_DIGIT_RUN_RE = /\d{5,}/;
const PHONE_GROUP_RE = /\b\d{3,4}[- .]\d{3,4}[- .]\d{3,4}\b/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/;

const ALLOWED_NUMERIC_SUMMARY_KEYS = new Set([
  "total",
  "totalViolations",
  "totalCases",
  "totalSlips",
  "totalRequests",
  "pending",
  "resolved",
  "approved",
  "denied",
  "cancelled",
  "onGoing",
  "count",
]);

const ALLOWED_COUNT_MAP_KEYS = new Set([
  "counts",
  "violationCounts",
  "slipCounts",
  "byType",
  "byStatus",
  "bySchoolYear",
  "byCategory",
  "byMonth",
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSchoolYear(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return SCHOOL_YEAR_RE.test(trimmed) ? trimmed.replace(/\s+/g, "") : undefined;
}

function sanitizeCategoryLabel(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || !SAFE_LABEL_RE.test(trimmed)) return undefined;
  if (LONG_DIGIT_RUN_RE.test(trimmed) || PHONE_GROUP_RE.test(trimmed)) return undefined;
  return trimmed;
}

function sanitizeDate(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!ISO_DATE_RE.test(trimmed)) return undefined;
    const datePart = trimmed.slice(0, 10);
    const parsed = new Date(`${datePart}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? undefined : datePart;
  }
  if (isPlainObject(value)) {
    const seconds = Number.isFinite(value._seconds)
      ? value._seconds
      : Number.isFinite(value.seconds)
        ? value.seconds
        : null;
    if (seconds === null) return undefined;
    const parsed = new Date(seconds * 1000);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString().slice(0, 10);
  }
  return undefined;
}

function sanitizeCountMap(value) {
  if (!isPlainObject(value)) return undefined;
  if (Object.keys(value).length > MAX_MAP_KEYS) throw new RangeError("Summary count map is too large");
  const clean = {};
  let kept = 0;
  for (const [rawKey, rawVal] of Object.entries(value)) {
    if (kept >= MAX_MAP_KEYS) break;
    if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
    const key = sanitizeSchoolYear(rawKey) || sanitizeCategoryLabel(rawKey);
    if (!key) continue;
    clean[key] = rawVal;
    kept += 1;
  }
  return kept > 0 ? clean : undefined;
}

function sanitizeAggregateObject(input) {
  const clean = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "schoolYear") {
      const schoolYear = sanitizeSchoolYear(value);
      if (schoolYear) clean.schoolYear = schoolYear;
    } else if (ALLOWED_NUMERIC_SUMMARY_KEYS.has(key) && typeof value === "number" && Number.isFinite(value)) {
      clean[key] = value;
    } else if (ALLOWED_COUNT_MAP_KEYS.has(key)) {
      const map = sanitizeCountMap(value);
      if (map) clean[key] = map;
    }
  }
  return clean;
}

function sanitizeCaseItem(item) {
  if (!isPlainObject(item)) return null;
  const clean = {};
  const type = sanitizeCategoryLabel(item.type);
  const violation = sanitizeCategoryLabel(item.violation);
  const status = sanitizeCategoryLabel(item.status);
  const schoolYear = sanitizeSchoolYear(item.schoolYear);
  const date = sanitizeDate(item.date);
  if (type) clean.type = type;
  if (violation) clean.violation = violation;
  if (status) clean.status = status;
  if (schoolYear) clean.schoolYear = schoolYear;
  if (date) clean.date = date;
  if (typeof item.count === "number" && Number.isFinite(item.count)) clean.count = item.count;
  return Object.keys(clean).length > 0 ? clean : null;
}

function sanitizeSlipItem(item) {
  if (!isPlainObject(item)) return null;
  const clean = {};
  const type = sanitizeCategoryLabel(item.type);
  const status = sanitizeCategoryLabel(item.status);
  const schoolYear = sanitizeSchoolYear(item.schoolYear);
  const date = sanitizeDate(item.date);
  if (type) clean.type = type;
  if (status) clean.status = status;
  if (schoolYear) clean.schoolYear = schoolYear;
  if (date) clean.date = date;
  if (typeof item.count === "number" && Number.isFinite(item.count)) clean.count = item.count;
  return Object.keys(clean).length > 0 ? clean : null;
}

function sanitizeCollection(input, itemSanitizer) {
  if (Array.isArray(input)) {
    if (input.length > MAX_ARRAY_ITEMS) throw new RangeError("Summary collection is too large");
    const items = [];
    const limit = Math.min(input.length, MAX_ARRAY_ITEMS);
    for (let i = 0; i < limit; i += 1) {
      const sanitized = itemSanitizer(input[i]);
      if (sanitized) items.push(sanitized);
    }
    return items;
  }
  if (isPlainObject(input)) {
    return sanitizeAggregateObject(input);
  }
  throw new TypeError("Expected an object or array");
}

function scrubSummaryData(input) {
  if (!isPlainObject(input)) throw new TypeError("Expected an object");
  const source = JSON.stringify(input);
  if (Buffer.byteLength(source, "utf8") > MAX_INPUT_BYTES) throw new RangeError("Payload too large");
  return {
    allData: sanitizeCollection(input.allData, sanitizeCaseItem),
    slipData: sanitizeCollection(input.slipData, sanitizeSlipItem),
  };
}

function createGetSummary(post = axios.post) {
  return async (req, res) => {
    try {
      const body = req.body;
      if (
        !isPlainObject(body) ||
        Object.keys(body).some((key) => !["allData", "slipData"].includes(key)) ||
        !Object.hasOwn(body, "allData") ||
        !Object.hasOwn(body, "slipData") ||
        !body.allData ||
        typeof body.allData !== "object" ||
        !body.slipData ||
        typeof body.slipData !== "object"
      ) {
        return res.status(400).json({ error: "Invalid summary request" });
      }
      let cleaned;
      try {
        cleaned = scrubSummaryData({ allData: body.allData, slipData: body.slipData });
      } catch (error) {
        return res
          .status(error instanceof RangeError ? 413 : 400)
          .json({ error: error instanceof RangeError ? "Summary request is too large" : "Invalid summary request data" });
      }

      // External fields: strict allowlist of structured aggregate/category fields from allData and slipData only;
      // free-text, unknown keys, auth identity, and request metadata are dropped before calling OpenRouter.
      const prompt = `Summarize this de-identified student dashboard data into a short summary and a detailed report. Return strict JSON with shortSummary and detailedSummary.\n\nViolations:\n${JSON.stringify(cleaned.allData)}\n\nRequests:\n${JSON.stringify(cleaned.slipData)}`;
      const response = await post("https://openrouter.ai/api/v1/chat/completions", {
        model: "mistralai/mistral-nemo:free",
        messages: [{ role: "user", content: prompt }],
        max_tokens: 2000,
      }, {
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          "HTTP-Referer": "http://localhost:5173",
          "X-Title": "Student Summary Report",
          "Content-Type": "application/json",
        },
      });
      const rawText = response.data.choices?.[0]?.message?.content?.trim();
      let parsed;
      try { parsed = JSON.parse(rawText || "{}"); } catch { parsed = {}; }
      if (!isPlainObject(parsed)) parsed = {};
      return res.json({
        shortSummary: typeof parsed.shortSummary === "string" ? parsed.shortSummary : "No summary generated.",
        detailedSummary: typeof parsed.detailedSummary === "string" ? parsed.detailedSummary : "",
      });
    } catch {
      return res.status(502).json({ error: "Failed to generate summary" });
    }
  };
}

module.exports = { getSummary: createGetSummary(), createGetSummary, scrubSummaryData, MAX_INPUT_BYTES };
