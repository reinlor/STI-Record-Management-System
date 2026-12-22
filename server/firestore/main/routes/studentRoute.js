const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const { makeSecureUpload } = require("../../../middleware/secureUpload");

const { addStudent, getStudents, updateStudent, getStudent, getActiveStudent, getArchivedStudent, archiveStudent, restoreStudent, searchStudent, checkStudentNumber, checkEmail } = require("../controller/studentController.js");

const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.join(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 10 * 1024 * 1024, maxFiles: 5, maxTotalBytes: 30 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png', '.pdf'] });
const { requireGuidanceRole } = require("../../../middleware/rbac");
const { isOwner } = require("../../../middleware/securityPolicy");
router.use((req, res, next) => {
  if (req.user?.role === "Student" && req.method === "GET" && req.path === `/get/${req.user.uid}` && isOwner(req, req.user.uid)) return next();
  if (req.user?.role === "Student" && req.method === "PUT" && req.path === `/update/${req.user.uid}` && isOwner(req, req.user.uid)) return next();
  return requireGuidanceRole(req, res, next);
});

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

router.get("/", getStudents);                       // For retrieving all student data
router.get("/get/:sid", getStudent);                // For retrieving student data by ID
router.get("/active", getActiveStudent);            // For retrieving student data by ID
router.get("/archived", getArchivedStudent);        // For retrieving student data by ID
router.post("/create", upload("attachments"), addStudent); // Accept up to 5 files
router.put("/update/:sid", upload("attachments"), allowStudentSelfUpdate, updateStudent); // Guidance can manage records; students can update limited self-profile fields
router.put("/archiveData/:sid", archiveStudent);      // For archiving student data
router.put("/restoreData/:sid", restoreStudent);      // For archiving student data
router.get("/search", searchStudent)                // For autofill search
router.get("/check/studentNumber/:studentNumber", checkStudentNumber);  // For checking student number
router.get("/check/email", checkEmail);   

module.exports = router;
