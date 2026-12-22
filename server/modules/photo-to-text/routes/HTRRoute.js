const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const controller = require('../controllers/HTRController');
const multer = require('multer');
const { makeSecureUpload } = require('../../../middleware/secureUpload');

// store uploads in server/uploads
const uploadDir = path.resolve(__dirname, '../../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${unique}${ext}`);
  }
});
const upload = makeSecureUpload({ storage, maxFileBytes: 10 * 1024 * 1024, maxFiles: 6, maxTotalBytes: 30 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png', '.tif', '.tiff'] });

// accept many files named 'files' (frontend will append multiple 'files' entries)
router.post('/ocr', upload('files'), controller.ocrUpload);

module.exports = router;
