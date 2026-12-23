const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const { makeSecureUpload } = require("../../../middleware/secureUpload");

const { addStudent, getStudents, updateStudent, getStudent, getActiveStudent, getArchivedStudent, archiveStudent, restoreStudent, searchStudent, checkStudentNumber, checkEmail } = require("../controller/studentController.js");

const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.join(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 10 * 1024 * 1024, maxFiles: 5, maxTotalBytes: 30 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png', '.pdf'] });
const { guidanceRoles, requireGuidanceRole } = require("../../../middleware/rbac");
const { isOwner } = require("../../../middleware/securityPolicy");

function requireGuidanceOrStudentOwner(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required", status: 401 });
  }
  if (guidanceRoles.includes(req.user.role)) {
    return next();
  }
  if (req.user.role === "Student" && isOwner(req, req.params.sid)) {
    return next();
  }
  return res.status(403).json({ error: "Insufficient permissions", status: 403 });
}

const selfEditablePaths = new Set([
  "interests.sports", "interests.hobbies", "interests.talents", "interests.socioCivic", "interests.organization",
  "studentProfile.nickname", "studentProfile.gender", "studentProfile.birthday", "studentProfile.nationality", "studentProfile.religion", "studentProfile.section",
  "contactInfo.email", "contactInfo.contactNo", "contactInfo.homeNo", "contactInfo.workNo",
  "contactInfo.address.currentAddress", "contactInfo.address.permanentAddress", "contactInfo.address.provincialAddress",
  "familyBackground.siblings", "familyBackground.address", "familyBackground.statusOfParent", "familyBackground.birthOrder",
  ...["fatherInfo", "motherInfo"].flatMap((group) => ["name", "birthday", "nationality", "religion", "educationalAttainment", "occupation", "contactNo", "email"].map((field) => `familyBackground.${group}.${field}`)),
  ...["name", "relation", "contactNo", "email"].map((field) => `familyBackground.guardian.${field}`),
  "familyBackground.emergency.name", "familyBackground.emergency.contactNo",
  "educationalBackground.likedSubject", "educationalBackground.leastSubject", "educationalBackground.extraCurricular", "educationalBackground.awards",
  ...["elementary", "juniorHighSchool", "seniorHighSchool", "college"].flatMap((group) => ["schoolName", "dateEnrolled"].map((field) => `educationalBackground.${group}.${field}`)),
  "workExperience.name", "workExperience.duration", "workExperience.description", "workExperience.contactNo", "workExperience.email",
  "lifeCircumstances.recentLoss", "lifeCircumstances.currentConcern",
  ...["hospitalized", "reason", "operation", "illness", "prescribedDrug", "hereditary", "doctorLastSeen"].map((field) => `health.${field}`),
]);
function allowStudentSelfUpdate(req, res, next) {
  if (req.user?.role !== "Student") return next();
  let body = req.body || {};
  if (typeof body.health === "string") {
    try { body = { ...body, health: JSON.parse(body.health) }; }
    catch { return res.status(400).json({ error: "Invalid health format" }); }
  }
  if (req.files?.length || req.body?.deleteCerts || !body || !Object.keys(body).length) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }
  const paths = [];
  const collect = (value, prefix) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(value)) collect(child, prefix ? `${prefix}.${key}` : key);
    } else paths.push(prefix);
  };
  collect(body, "");
  if (!paths.length || paths.some((field) => !selfEditablePaths.has(field))) {
      return res.status(403).json({ error: "Insufficient permissions" });
  }
  return next();
}

router.get("/", requireGuidanceRole, getStudents);                                                  // Guidance only: list all students
router.get("/get/:sid", requireGuidanceOrStudentOwner, getStudent);                                  // Guidance or owning Student
router.get("/active", requireGuidanceRole, getActiveStudent);                                        // Guidance only: list active students
router.get("/archived", requireGuidanceRole, getArchivedStudent);                                    // Guidance only: list archived students
router.post("/create", requireGuidanceRole, upload("attachments"), addStudent);                      // Guidance only: create student (up to 5 files)
router.put("/update/:sid", requireGuidanceOrStudentOwner, upload("attachments"), allowStudentSelfUpdate, updateStudent); // Guidance can manage records; Students can update limited self-profile fields
router.put("/archiveData/:sid", requireGuidanceRole, archiveStudent);                                // Guidance only: archive student
router.put("/restoreData/:sid", requireGuidanceRole, restoreStudent);                                // Guidance only: restore student
router.get("/search", requireGuidanceRole, searchStudent);                                           // Guidance only: autofill search
router.get("/check/studentNumber/:studentNumber", requireGuidanceRole, checkStudentNumber);          // Guidance only: check student number
router.get("/check/email", requireGuidanceRole, checkEmail);                                         // Guidance only: check email

module.exports = router;
