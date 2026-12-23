const express = require("express");
const router = express.Router();
const controller = require("../controller/surveyResponseController");
const { getSurveyResponsesCollection } = require("../models/surveyResponseModel");
const { requireRole } = require("../../../middleware/rbac");
const { isOwner } = require("../../../middleware/securityPolicy");

router.post("/submit", requireRole(["Student"]), controller.submitSurvey);
router.get("/getAll", requireRole(["Admin", "Disciplinary", "Super Admin"]), controller.getAllSummaries);
router.get("/get/:surveyName", requireRole(["Admin", "Disciplinary", "Super Admin"]), controller.getSurveySummary);
router.get("/getRaw/:surveyName", requireRole(["Admin", "Disciplinary", "Super Admin"]), controller.getRawResponses);

// ✅ Check if a student has already answered
router.get("/check/:surveyName/:studentId", requireRole(["Student"]), async (req, res) => {
  const { surveyName, studentId } = req.params;
  if (!isOwner(req, studentId)) return res.status(403).json({ error: "Insufficient permissions" });
  try {
    const snapshot = await getSurveyResponsesCollection()
      .where("surveyName", "==", surveyName)
      .where("studentId", "==", studentId)
      .limit(1)
      .get();

    return res.json({ hasAnswered: !snapshot.empty });
  } catch (err) {
    console.error("check survey error:", err);
    return res.status(500).json({ error: "Failed to check survey status" });
  }
});

module.exports = router;

