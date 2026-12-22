const express = require("express");

const { addTeacher, updateTeacher, getTeachers, getTeacherByID } = require("../controller/teacherController");

const router = express.Router();
const { requireRole } = require("../../../middleware/rbac");
const guidance = requireRole(["Admin", "Disciplinary", "Super Admin"]);
router.use((req, res, next) => req.method === "GET" && req.path === `/${req.user.uid}` ? next() : guidance(req, res, next));

router.post("/add", addTeacher);            // For creating a teacher profile
router.put("/update/:uid", updateTeacher);  // For updating a teacher profile
router.get("/", getTeachers);               // For retrieving all teacher profile
router.get("/:uid", getTeacherByID);        // For retrieving all teacher profile by ID

module.exports = router;
