const express = require("express");
const multer = require("multer");
const { makeSecureUpload } = require("../../../middleware/secureUpload");

const {
    addAnnouncement,
    addProgram,
    addStrand,
    changeWellnessLink,
    getProgram,
    getStrand,
    getWellnessLink,
    getAnnouncement,
    addCollegeStudentHandbook,
    getCollegeStudentHandbook,
    addShsStudentHandbook,
    getShsStudentHandbook,
    getViolations,
    getSchoolPeriod,
    addViolationCategory,
    updateViolationCategory,
    updateSchoolPeriod,
    getAllContent,
    getAllOffenses,
    deleteViolationCategory,
    updateProgram,
    deleteProgram,
    updateStrand,
    deleteStrand,
    deleteAnnouncement,
    updateAnnouncement
} = require("../controller/contentManagementController.js");

const upload = makeSecureUpload({ storage: multer.memoryStorage(), maxFileBytes: 20 * 1024 * 1024, maxFiles: 1, allowedExtensions: ['.pdf'] });

const router = express.Router();
const { requireGuidanceRole } = require("../../../middleware/rbac");
router.use((req, res, next) => req.method === "GET" && req.path === "/wellness/get" && req.user?.role === "Student"
  ? next()
  : requireGuidanceRole(req, res, next));

router.post("/announcement/add", addAnnouncement);
router.post("/program/add", addProgram);
router.post("/strand/add", addStrand);
router.put("/program/update", updateProgram);
router.delete("/program/delete", deleteProgram);
router.put("/strand/update", updateStrand);
router.delete("/strand/delete", deleteStrand);

router.put("/wellness/change", changeWellnessLink);
router.put("/studentHandbook/add", upload("file", "single"), addCollegeStudentHandbook);
router.put("/shsStudentHandbook/add", upload("file", "single"), addShsStudentHandbook);

router.get("/program/get", getProgram);
router.get("/strand/get", getStrand);
router.get("/wellness/get", getWellnessLink);

router.get("/announcement/get", getAnnouncement);
router.delete("/announcement/delete", deleteAnnouncement)
router.put("/announcement/update", updateAnnouncement)


router.get("/studentHandbook/get", getCollegeStudentHandbook);
router.get("/shsStudentHandbook/get", getShsStudentHandbook);

router.post("/violations/add", addViolationCategory)
router.put("/violations/update", updateViolationCategory)
router.get("/violations/get", getViolations);
router.delete("/violations/delete", deleteViolationCategory);

router.put('/schoolPeriod/update', updateSchoolPeriod);
router.get("/schoolPeriod/get", getSchoolPeriod);

router.get("/getAll", getAllContent)
router.get("/offenses/get", getAllOffenses)

module.exports = router;
