const express = require("express");
const multer = require("multer");
const path = require("path");
const { makeSecureUpload } = require("../../../middleware/secureUpload");

const {
  addAbsentSlip,
  getAllAbsentSlip,
  getAbsentSlip,
  getAllSlips,
  getAllSlipsById,
  updateSlipStatus,
  cancelRequestSlip,
  followUpSlip
} = require("../controller/slipController");

const router = express.Router();
const { requireRole } = require("../../../middleware/rbac");
const { isOwner } = require("../../../middleware/securityPolicy");
const guidance = requireRole(["Admin", "Disciplinary", "Super Admin"]);
const student = requireRole(["Student"]);
const teacher = requireRole(["Teacher"]);

const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.join(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 10 * 1024 * 1024, maxFiles: 3, maxTotalBytes: 25 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png', '.pdf'] });

// Absent Slips
router.post("/absentSlip/add/", student, upload("attachments"), addAbsentSlip);
router.get("/absentSlip", guidance, getAllAbsentSlip);
router.get("/absentSlip/:sid", (req, res, next) => ["Student", "Admin", "Disciplinary", "Super Admin"].includes(req.user.role) && (req.user.role !== "Student" || isOwner(req, req.params.sid)) ? next() : res.status(403).json({error:"Insufficient permissions"}), getAbsentSlip);

// All Slips
router.get('/allSlips', guidance, getAllSlips);
router.get('/allSlips/:sid', (req, res, next) => ["Student", "Admin", "Disciplinary", "Super Admin"].includes(req.user.role) && (req.user.role !== "Student" || isOwner(req, req.params.sid)) ? next() : res.status(403).json({error:"Insufficient permissions"}), getAllSlipsById);
router.put('/update/:slipType/:slipId', guidance, updateSlipStatus);
router.put('/cancel/:slipType/:slipId', (req, res, next) => ["Student", "Teacher"].includes(req.user.role) || ["Admin", "Disciplinary", "Super Admin"].includes(req.user.role) ? next() : res.status(403).json({error:"Insufficient permissions"}), cancelRequestSlip);
router.post('/followup/:slipType/:slipId', requireRole(["Student", "Teacher"]), followUpSlip);

module.exports = router;
