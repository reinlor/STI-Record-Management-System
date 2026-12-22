const express = require('express');
const multer = require('multer');
const { makeSecureUpload } = require('../../../middleware/secureUpload');
const { bulkUpload } = require('./bulkUploadController');
const router = express.Router();
const upload = makeSecureUpload({ storage: multer.memoryStorage(), maxFileBytes: 15 * 1024 * 1024, maxFiles: 1, allowedExtensions: ['.xlsx'] });

router.post('/students', upload('file', 'single'), bulkUpload);

module.exports = router;
