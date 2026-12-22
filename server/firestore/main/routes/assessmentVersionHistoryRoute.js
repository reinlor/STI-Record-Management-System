const express = require('express');

const {
    addVersion
} = require("../controller/assessmentVersionHistoryController");

const router = express.Router();
const { requireGuidanceRole } = require("../../../middleware/rbac");

router.post("/add", requireGuidanceRole, addVersion);

module.exports = router;

// Unfinished
