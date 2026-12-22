const express = require("express");

const {
  addReferral,
  updateReferral,
  getAllReferral,
  getReferral,
  getReferralById,
  cancelReferral,
  followUpReferral
} = require("../controller/referralController");

const router = express.Router();
const { requireRole } = require("../../../middleware/rbac");
const { isOwner } = require("../../../middleware/securityPolicy");
const guidance = requireRole(["Admin", "Disciplinary", "Super Admin"]);
const teacher = requireRole(["Teacher"]);

router.post("/add", teacher, addReferral);
router.put("/update/:id", guidance, updateReferral);
router.get("/getAll", guidance, getAllReferral);
router.get("/get/:id", guidance, getReferral);
router.get("/get/employee/:employeeID", requireRole(["Teacher", "Admin", "Disciplinary", "Super Admin"]), (req, res, next) => req.user.role === "Teacher" && !isOwner(req, req.params.employeeID) ? res.status(403).json({error:"Insufficient permissions"}) : next(), getReferralById);
router.put("/cancel/:referralId", requireRole(["Teacher", "Admin", "Disciplinary", "Super Admin"]), cancelReferral);
router.post("/followup/:referralId", teacher, followUpReferral);

module.exports = router;
