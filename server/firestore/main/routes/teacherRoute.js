const express = require("express");

const { addTeacher, updateTeacher, getTeachers, getTeacherByID } = require("../controller/teacherController");

const router = express.Router();
const { requireRole } = require("../../../middleware/rbac");
const guidance = requireRole(["Admin", "Disciplinary", "Super Admin"]);
router.use((req, res, next) => {
  if (req.method !== "GET") return next();
  try { decodeURIComponent(req.path); return next(); }
  catch (error) { if (error instanceof URIError) return res.status(400).json({ error: "Invalid teacher ID" }); throw error; }
});
const selfRead = (req, res, next) => {
  const uid = String(req.params.uid || "").replace(/\/$/, "");
  return uid && uid === req.user?.uid ? next() : guidance(req, res, next);
};

router.post("/add", guidance, addTeacher);            // For creating a teacher profile
router.put("/update/:uid", guidance, updateTeacher);  // For updating a teacher profile
router.get("/", guidance, getTeachers);               // For retrieving all teacher profile
router.get("/:uid", selfRead, getTeacherByID);        // For retrieving all teacher profile by ID

module.exports = router;
