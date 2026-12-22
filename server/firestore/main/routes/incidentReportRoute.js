const express = require('express');
const multer = require("multer");
const path = require("path");
const { makeSecureUpload } = require("../../../middleware/secureUpload");


const {
    addIncident,
    getAllIncident,
    getIncidentByID,
    updateIncident
} = require('../controller/incidentReportController.js');

const router = express.Router();
const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.resolve(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 10 * 1024 * 1024, maxFiles: 5, maxTotalBytes: 30 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png', '.pdf'] });

router.post("/add", upload("attachments"), addIncident);
router.get('/getAll', getAllIncident);
router.get('/get/:sid', getIncidentByID);
router.put('/update/:_id', updateIncident);

module.exports = router;
