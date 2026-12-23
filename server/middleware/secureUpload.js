const fsp = require("fs/promises");
const path = require("path");
const multer = require("multer");

const TYPES = {
  ".jpg": ["image/jpeg", "jpeg"], ".jpeg": ["image/jpeg", "jpeg"],
  ".png": ["image/png", "png"], ".pdf": ["application/pdf", "pdf"],
  ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "zip"],
  ".zip": ["application/zip", "zip"], ".csv": ["text/csv", "text/plain", "application/vnd.ms-excel", "text"],
  ".txt": ["text/plain", "text"], ".tif": ["image/tiff", "tiff"], ".tiff": ["image/tiff", "tiff"],
};

function signatureOk(buffer, kind) {
  if (kind === "jpeg") return buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9;
  if (kind === "png") return buffer.length >= 12 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && buffer.toString("ascii", 12, 16) === "IHDR";
  if (kind === "pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (kind === "zip") return buffer.length >= 4 && ["504b0304", "504b0506", "504b0708"].includes(buffer.subarray(0, 4).toString("hex"));
  if (kind === "tiff") return ["49492a00", "4d4d002a"].includes(buffer.subarray(0, 4).toString("hex"));
  if (kind === "text") {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      return !text.includes("\u0000") && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);
    } catch { return false; }
  }
  return false;
}

function makeSecureUpload({ storage = multer.memoryStorage(), maxFileBytes, maxFiles, maxTotalBytes = maxFileBytes * maxFiles, allowedExtensions, maxFields = 30, maxFieldBytes = 64 * 1024 }) {
  const allowed = new Set(allowedExtensions);
  const parser = multer({
    storage,
    limits: { fileSize: maxFileBytes, files: maxFiles, fields: maxFields, fieldSize: maxFieldBytes, parts: maxFiles + maxFields },
    fileFilter(_req, file, cb) {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const types = TYPES[ext];
      if (!allowed.has(ext) || !types || !types.includes((file.mimetype || "").toLowerCase())) return cb(Object.assign(new Error("Unsupported file type"), { code: "UPLOAD_UNSUPPORTED" }));
      cb(null, true);
    },
  });
  return (field, mode = "array") => (req, res, next) => {
    const parse = mode === "array" ? parser.array(field, maxFiles) : parser.single(field);
    parse(req, res, async (error) => {
      const files = req.files ? (Array.isArray(req.files) ? req.files : Object.values(req.files).flat()) : (req.file ? [req.file] : []);
      const cleanup = async () => Promise.all(files.map((f) => f.path ? fsp.unlink(f.path).catch(() => {}) : Promise.resolve()));
      if (error) {
        await cleanup();
        const tooLarge = error.code === "LIMIT_FILE_SIZE" || error.code === "LIMIT_PART_COUNT" || error.code === "LIMIT_FIELD_COUNT" || error.code === "LIMIT_FIELD_VALUE";
        const tooMany = error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE";
        return res.status(tooLarge || tooMany ? 413 : error.code === "UPLOAD_UNSUPPORTED" ? 415 : 400).json({ error: tooLarge ? "Upload exceeds size limits" : tooMany ? "Too many files" : error.code === "UPLOAD_UNSUPPORTED" ? "Unsupported file type" : "Invalid upload" });
      }
      try {
        if (files.reduce((sum, file) => sum + file.size, 0) > maxTotalBytes) {
          await cleanup();
          return res.status(413).json({ error: "Upload exceeds total size limit" });
        }
        for (const f of files) {
          const ext = path.extname(f.originalname || "").toLowerCase();
          const kind = TYPES[ext]?.at(-1);
          const buffer = f.buffer || await fsp.readFile(f.path);
          if (!signatureOk(buffer, kind)) {
            await cleanup();
            return res.status(415).json({ error: "File content does not match its declared type" });
          }
        }
      } catch {
        await cleanup();
        return res.status(400).json({ error: "Invalid upload" });
      }
      let cleaned = false;
      const cleanOnce = () => { if (!cleaned) { cleaned = true; void cleanup(); } };
      res.once("finish", cleanOnce);
      res.once("close", cleanOnce);
      return next();
    });
  };
}

module.exports = { makeSecureUpload, signatureOk };
