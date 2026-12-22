const axios = require("axios");

const MAX_INPUT_BYTES = 512 * 1024;
const IDENTIFYING_KEY = /^(?:.*name.*|.*email.*|.*phone.*|.*mobile.*|.*address.*|.*lrn.*|.*student.?id.*|.*student.?number.*|.*sid.*|.*uid.*|.*birthdate.*|.*dateofbirth.*)$/i;
const NAME_KEY = /^(?:.*name.*)$/i;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

function scrubSummaryData(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Expected an object");
  const source = JSON.stringify(input);
  if (Buffer.byteLength(source, "utf8") > MAX_INPUT_BYTES) throw new RangeError("Payload too large");
  const knownNames = new Set();
  const collect = (value, depth = 0) => {
    if (depth > 12) throw new TypeError("Payload is too deeply nested");
    if (Array.isArray(value)) return value.forEach((item) => collect(item, depth + 1));
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (NAME_KEY.test(key) && typeof child === "string" && child.trim().length >= 2) knownNames.add(child.trim());
      if (child && typeof child === "object") collect(child, depth + 1);
    }
  };
  collect(input);
  const scrubString = (text) => {
    let value = text.replace(EMAIL_RE, "[EMAIL]");
    for (const name of [...knownNames].sort((a, b) => b.length - a.length)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      value = value.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "giu"), "$1[STUDENT]");
    }
    value = value.replace(/\b(?:LRN|student(?:\s*(?:ID|number|no\.?))?)\s*[:#-]?\s*[A-Z0-9-]{5,}\b/gi, "[ID]");
    value = value.replace(/\b(?:20\d{2}[- ]?\d{4,8}|[A-Z]{1,3}[- ]?\d{5,12})\b/gi, "[ID]");
    value = value.replace(/\b\d{10,}\b/g, "[ID]");
    value = value.replace(/\b(?:\+?\d{1,3}[ .-]?)?(?:\(?\d{2,4}\)?[ .-]?)\d{3,4}[ .-]?\d{3,4}\b/g, "[PHONE]");
    value = value.replace(/\b\d{1,6}\s+[\p{L}.'-]+(?:\s+[\p{L}.'-]+){0,3}\s+(?:street|st\.?|road|rd\.?|avenue|ave\.?|drive|dr\.?|lane|ln\.?|boulevard|blvd\.?|village|barangay|brgy\.?)\b[^,;\n]*/giu, "[ADDRESS]");
    value = value.replace(/\bP\.?\s*O\.?\s+Box\s+\d+\b/gi, "[ADDRESS]");
    return value;
  };
  const walk = (value, depth = 0) => {
    if (depth > 12) throw new TypeError("Payload is too deeply nested");
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    if (value && typeof value === "object") {
      const clean = {};
      for (const [key, child] of Object.entries(value)) {
        if (IDENTIFYING_KEY.test(key)) continue;
        clean[key] = walk(child, depth + 1);
      }
      return clean;
    }
    return typeof value === "string" ? scrubString(value) : value;
  };
  return walk(input);
}

function createGetSummary(post = axios.post) {
  return async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !["allData", "slipData"].includes(key)) || !Object.hasOwn(body, "allData") || !Object.hasOwn(body, "slipData") || !body.allData || typeof body.allData !== "object" || !body.slipData || typeof body.slipData !== "object") return res.status(400).json({ error: "Invalid summary request" });
      let cleaned;
      try { cleaned = scrubSummaryData({ allData: body.allData, slipData: body.slipData }); }
      catch (error) { return res.status(error instanceof RangeError ? 413 : 400).json({ error: error instanceof RangeError ? "Summary request is too large" : "Invalid summary request data" }); }

      // External fields: de-identified allData and slipData only; no auth identity or request metadata is transmitted.
      const prompt = `Summarize this de-identified student dashboard data into a short summary and a detailed report. Return strict JSON with shortSummary and detailedSummary.\n\nViolations:\n${JSON.stringify(cleaned.allData)}\n\nRequests:\n${JSON.stringify(cleaned.slipData)}`;
      const response = await post("https://openrouter.ai/api/v1/chat/completions", {
        model: "mistralai/mistral-nemo:free", messages: [{ role: "user", content: prompt }], max_tokens: 2000,
      }, { headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "HTTP-Referer": "http://localhost:5173", "X-Title": "Student Summary Report", "Content-Type": "application/json" } });
      const rawText = response.data.choices?.[0]?.message?.content?.trim();
      let parsed;
      try { parsed = JSON.parse(rawText || "{}"); } catch { parsed = {}; }
      return res.json({ shortSummary: typeof parsed.shortSummary === "string" ? parsed.shortSummary : "No summary generated.", detailedSummary: typeof parsed.detailedSummary === "string" ? parsed.detailedSummary : "" });
    } catch {
      return res.status(502).json({ error: "Failed to generate summary" });
    }
  };
}

module.exports = { getSummary: createGetSummary(), createGetSummary, scrubSummaryData, MAX_INPUT_BYTES };
