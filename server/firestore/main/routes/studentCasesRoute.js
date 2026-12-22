const express = require("express");
const multer = require("multer");
const path = require("path");
const multer = require("multer");
const { makeSecureUpload } = require("../../../middleware/secureUpload");
const { addViolation, deleteViolation, getAllViolations, getViolations, updateViolation } = require("../controller/studentCasesController");
const router = express.Router();
const { requireGuidanceRole } = require("../../../middleware/rbac");
router.use(requireGuidanceRole);

const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.join(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 8 * 1024 * 1024, maxFiles: 1, allowedExtensions: ['.jpg', '.jpeg', '.png'] });

router.post("/add", upload("proof", "single"), addViolation);                // For adding new violations
router.delete("/delete/:id", deleteViolation);                            // For deleting violations
router.get("/", getAllViolations);                                        // for retrieving all violation
router.get("/allViolations/:sid", getViolations)                          // for retrieving violation by ID
router.put("/update/:id", updateViolation)                                // for updating violation

module.exports = router;
